#!/usr/bin/env python3
"""Daily price collector for the skincare price tracker. Needs only Python 3.9+.

  python collector.py check     test the login and show the balance (free)
  python collector.py collect   fetch today's prices (run daily)
  python collector.py export    write prices.json and prices.csv for the site
  python collector.py report    do the stores' prices actually differ?
"""
import argparse, base64, csv, json, os, re, sqlite3, sys, time, unicodedata
import urllib.error, urllib.request
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
API = os.environ.get("DATAFORSEO_URL", "https://api.dataforseo.com").rstrip("/")
US, ENGLISH = 2840, "en"
JUMP = 0.40          # a change this large must show up on a second day before it is trusted
STALE_DAYS = 3       # older prices are marked stale in the export
SET_WORDS = {"set", "kit", "duo", "trio", "bundle", "collection", "value", "refill", "sample", "mini", "travel", "lot"}
SEARCH = "merchant/google/products"
WAITING = {20100, 40601, 40602}   # created, handed to a worker, in the queue


def load_env():
    f = HERE / ".env"
    if f.exists():
        for line in f.read_text(encoding="utf-8").splitlines():
            if "=" in line and not line.lstrip().startswith("#"):
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip().strip("'\""))


def call(method, path, body=None):
    login, pw = os.environ.get("DATAFORSEO_LOGIN"), os.environ.get("DATAFORSEO_PASSWORD")
    if not login or not pw:
        sys.exit("Add DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD to the .env file (see README).")
    req = urllib.request.Request(API + "/v3/" + path, method=method,
                                 data=None if body is None else json.dumps(body).encode())
    req.add_header("Authorization", "Basic " + base64.b64encode(f"{login}:{pw}".encode()).decode())
    req.add_header("Content-Type", "application/json")
    # Posting a task costs money, so only reads are ever retried.
    for attempt in range(4 if method == "GET" else 1):
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                data = json.load(r)
            break
        except urllib.error.HTTPError as e:
            if e.code == 401:
                sys.exit("DataForSEO refused the login. Use the API password from its API Access page.")
            if method != "GET" or e.code < 500 or attempt == 3:
                try:   # DataForSEO explains refusals in the body
                    d = json.loads(e.read())
                    t = (d.get("tasks") or [{}])[0] or {}
                    why = f": {t.get('status_code') or d.get('status_code')} {t.get('status_message') or d.get('status_message')}"
                except (ValueError, AttributeError, TypeError, OSError):
                    why = ""
                sys.exit(f"DataForSEO refused the request ({e.code}) on {path}{why}")
        except (urllib.error.URLError, TimeoutError) as e:
            if method != "GET" or attempt == 3:
                sys.exit(f"Could not reach DataForSEO: {e}")
        time.sleep(2 ** attempt)
    if data.get("status_code") != 20000:
        sys.exit(f"DataForSEO: {data.get('status_code')} {data.get('status_message')}")
    return data


def plain(s):
    return unicodedata.normalize("NFD", s or "").encode("ascii", "ignore").decode().lower()


def sizes_oz(title):
    """Sizes named in a title, in fluid ounces."""
    t = plain(title)
    out = [float(x) for x in re.findall(r"(\d*\.?\d+)\s*-?\s*(?:fl\.?\s*)?(?:oz|ounce)", t)]
    return out or [float(x) / 29.57 for x in re.findall(r"(\d*\.?\d+)\s*ml\b", t)]


def identify(it, product):
    """Work out which size a listing is. Returns (size, None) or (None, why not).

    Google gives every size the same title, so the size usually comes from the regular
    price: Lancôme's is the same at each store, and sale listings still show it."""
    t = plain(it.get("title"))
    missing = [w for w in product["must_have"] if w not in t]
    wrong = [w for w in product["must_not"] if w in t]
    extra = SET_WORDS & set(re.findall(r"[a-z]+", t))
    if missing or wrong or extra:
        return None, "different item"
    price, regular = it["price"], it.get("old_price") or it["price"]
    named = sizes_oz(it["title"])
    for size, usual in product["regular_prices"].items():
        if named and any(abs(s - float(size)) <= 0.06 * float(size) for s in named):
            return (size, None) if 0.3 * usual <= price <= 1.15 * usual else (None, "price does not fit the size")
        if not named and abs(regular - usual) <= 0.01 * usual:
            return size, None
    return None, "size not tracked" if named else f"no tracked size has a regular price of ${regular:g}"


def store_for(item, stores):
    name = re.sub(r"[^a-z0-9]", "", plain(item.get("seller_name") or item.get("seller") or ""))
    domain = plain(item.get("domain") or "").removeprefix("www.")
    for store, m in stores.items():
        if name in m["names"] or domain in m["domains"]:
            return store
    return None


def load_config():
    return json.loads((HERE / "products.json").read_text(encoding="utf-8"))


def open_db():
    db = sqlite3.connect(HERE / "prices.db")
    db.row_factory = sqlite3.Row
    db.executescript("""
      CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY, product TEXT, store TEXT, day TEXT, posted_at TEXT,
        cost REAL, state TEXT);
      CREATE TABLE IF NOT EXISTS prices(id INTEGER PRIMARY KEY, product TEXT, size TEXT, store TEXT, day TEXT,
        checked_at TEXT, price REAL, regular REAL, shipping REAL, free_over REAL, status TEXT, reason TEXT, title TEXT, url TEXT,
        own_search INTEGER, task TEXT);
      CREATE INDEX IF NOT EXISTS by_product ON prices(product, size, store, day);""")
    if "free_over" not in [c["name"] for c in db.execute("PRAGMA table_info(prices)")]:
        # The first version saved "free over $100" as a $100 fee.
        db.execute("ALTER TABLE prices ADD COLUMN free_over REAL")
        db.execute("UPDATE prices SET free_over=shipping, shipping=NULL WHERE shipping IN (35, 49, 50, 75, 100)")
        db.commit()
    return db


def now():
    return datetime.now(timezone.utc)


def today():
    return date.today().isoformat()


def post(path, tasks):
    """Post tasks; returns (task, id, cost) for each accepted one."""
    out = []
    for sent, got in zip(tasks, call("POST", path, tasks).get("tasks") or []):
        if got.get("status_code") == 20100:
            out.append((sent, got["id"], got.get("cost") or 0))
        else:
            print(f"  {sent.get('tag')}: not accepted, {got.get('status_message')}")
    return out


def fetch(task_id):
    """('wait' | 'done' | 'failed', result or message)"""
    t = (call("GET", f"{SEARCH}/task_get/advanced/{task_id}").get("tasks") or [{}])[0]
    code = t.get("status_code")
    if code in WAITING:
        return "wait", None
    if code != 20000:
        return "failed", f"{code} {t.get('status_message')}"
    return "done", (t.get("result") or [{}])[0] or {}


def wait_all(ids, minutes, on_done):
    """Returns the ids still in the queue."""
    left, end = list(ids), time.time() + minutes * 60
    pause = float(os.environ.get("POLL_SECONDS", 30))
    while left:
        for i in list(left):
            state, result = fetch(i)
            if state != "wait":
                left.remove(i)
                on_done(i, state, result)
        if not left or time.time() >= end:
            break
        time.sleep(pause)
    return left


def cmd_check(_):
    r = call("GET", "appendix/user_data")["tasks"][0]["result"][0]
    print(f"Login works. Balance: ${(r.get('money') or {}).get('balance', 0):.2f}")


def flatten(result):
    """Every listing in a search result, including those inside carousels."""
    out = []
    for it in (result or {}).get("items") or []:
        out += (it.get("items") or []) if "carousel" in (it.get("type") or "") else [it]
    return [x for x in out if x.get("title") and x.get("price")]


def shipping_of(it):
    """(cost or None when not stated, order total that ships free or None)"""
    d = it.get("delivery_info") or {}
    text, cost = plain(d.get("delivery_message")), (d.get("delivery_price") or {}).get("current")
    over = re.search(r"free .*?\$\s*([\d,.]*\d)\s*\+", text)
    if over:   # "Free delivery on $100+" reports its price as 100, which is not a fee
        limit = float(over[1].replace(",", ""))
        return (0 if it["price"] >= limit else None), limit
    return (cost if cost is not None else 0 if "free" in text else None), None


def judge(db, product, size, store, price, day):
    """A large jump must be seen on a second day before it is shown."""
    q = ("SELECT price FROM prices WHERE product=? AND size=? AND store=? AND status=? AND day<? "
         "ORDER BY day DESC, own_search DESC, id DESC LIMIT 1")
    last = db.execute(q, (product["id"], size, store, "ok", day)).fetchone()
    if last and abs(price - last["price"]) / last["price"] > JUMP:
        seen = db.execute(q, (product["id"], size, store, "held", day)).fetchone()
        if not seen or abs(price - seen["price"]) > 0.02 * price:
            return "held", f"jumped from ${last['price']:g} to ${price:g}; waiting for a second day"
    return "ok", None


def save(db, cfg, product, searched, result, day, task):
    """Store the five stores' listings from one search. Resale sellers are ignored."""
    when, best = now().isoformat(timespec="seconds"), {}
    for it in flatten(result):
        store = store_for(it, cfg["stores"])
        if not store or it.get("currency") not in (None, "USD"):
            continue
        size, why = identify(it, product)
        status, reason = judge(db, product, size, store, it["price"], day) if size else ("skipped", why)
        row = (product["id"], size, store, day, when, it["price"], it.get("old_price") or it["price"], *shipping_of(it),
               status, reason, it["title"], it.get("url") or it.get("shopping_url"), int(store == searched), task)
        key = (store, size, status) if size else (store, it["title"], it["price"])
        if key not in best or row[5] < best[key][5]:
            best[key] = row
    db.executemany("INSERT INTO prices(product,size,store,day,checked_at,price,regular,shipping,free_over,status,reason,title,url,"
                   "own_search,task) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", best.values())
    db.commit()


def cmd_collect(a):
    cfg, db, day = load_config(), open_db(), today()
    products = {p["id"]: p for p in cfg["products"]}
    have = {(r["product"], r["store"]) for r in db.execute("SELECT product, store FROM tasks WHERE day=? AND state!='failed'", (day,))}
    todo = [(p, s) for p in cfg["products"] for s in cfg["stores"] if a.force or (p["id"], s) not in have]
    tasks = [{"keyword": f"Lancôme {p['name']} {cfg['stores'][s]['search']}", "location_code": US, "language_code": ENGLISH,
              "depth": 40, "price_min": int(0.6 * min(p["regular_prices"].values())), "tag": f"{p['id']}|{s}"} for p, s in todo]
    new = 0
    for i in range(0, len(tasks), 100):
        for sent, tid, cost in post(SEARCH + "/task_post", tasks[i:i + 100]):
            db.execute("INSERT INTO tasks VALUES(?,?,?,?,?,?,'waiting')",
                       (tid, *sent["tag"].split("|"), day, now().isoformat(timespec="seconds"), cost))
            new += 1
        db.commit()
    print(f"Running {new} searches. This can take up to 45 minutes." if new else
          "Today's prices were already requested, so nothing new is charged.")
    # Includes anything left from an earlier run that was cut off.
    db.execute("UPDATE tasks SET state='failed' WHERE state='waiting' AND day<?", ((date.today() - timedelta(days=29)).isoformat(),))
    waiting = {r["id"]: dict(r) for r in db.execute("SELECT * FROM tasks WHERE state='waiting' ORDER BY day")}
    raw = {}

    def done(i, state, result):
        t = waiting[i]
        if state == "failed":
            print(f"  {t['product']} at {t['store']}: {result}")
        elif t["product"] in products:
            save(db, cfg, products[t["product"]], t["store"], result, t["day"], i)
            raw[f"{t['product']}|{t['store']}"] = [
                {k: x.get(k) for k in ("title", "seller", "price", "old_price", "product_id", "delivery_info")} for x in flatten(result)]
        db.execute("UPDATE tasks SET state=? WHERE id=?", ("failed" if state == "failed" else "done", i))
        db.commit()

    left = wait_all(waiting, a.wait, done)
    if raw:   # kept so a missing store can be looked into
        (HERE / "last_search.json").write_text(json.dumps({"day": day, "searches": raw}, ensure_ascii=False, indent=1), encoding="utf-8")
    if left:
        print(f"{len(left)} still in the queue. Run collect again later; they are already paid for.")
    show_day(db, cfg, day)
    cost = db.execute("SELECT COALESCE(SUM(cost),0) FROM tasks WHERE day=?", (day,)).fetchone()[0]
    print(f"\nCost today: ${cost:.4f}")
    cmd_export(a)


def cmd_import(a):
    """Add an earlier find_results.json as that day's prices. Free."""
    cfg, db = load_config(), open_db()
    data = json.loads(Path(a.file).read_text(encoding="utf-8"))
    if db.execute("SELECT 1 FROM prices WHERE day=? AND task='import'", (data["day"],)).fetchone():
        return print("Already imported.")
    for items in data["searches"].values():
        for p in cfg["products"]:
            save(db, cfg, p, None, {"items": items}, data["day"], "import")
    show_day(db, cfg, data["day"])
    cmd_export(a)


def daily(db, pid, size):
    """{store: {day: row}}, preferring the search made for that store."""
    out = {}
    for r in db.execute("SELECT * FROM prices WHERE product=? AND size=? AND status='ok' ORDER BY day, own_search, id", (pid, size)):
        out.setdefault(r["store"], {})[r["day"]] = r
    return out


def show_day(db, cfg, day):
    stores = list(cfg["stores"])
    print(f"\n{day:<46}" + "".join(f"{s[:11]:>12}" for s in stores))
    for p in cfg["products"]:
        for size, usual in p["regular_prices"].items():
            d = daily(db, p["id"], size)
            cells = [d.get(s, {}).get(day) for s in stores]
            print(f"{p['name'][:32]:<33}{size + ' oz':<13}" + "".join(f"{'$%g%s' % (c['price'], '*' if c['price'] < c['regular'] else '') if c else '-':>12}" for c in cells))
    print("* on sale")
    for h in db.execute("SELECT * FROM prices WHERE day=? AND status='held'", (day,)):
        print(f"Held: {h['product']} {h['size']} oz at {h['store']}, {h['reason']}")
    odd = db.execute("SELECT DISTINCT product, store, price, reason FROM prices WHERE day=? AND reason LIKE 'no tracked%'", (day,)).fetchall()
    for o in odd:
        print(f"Not used: {o['product']} at {o['store']} for ${o['price']:g}, {o['reason']}")


def cmd_export(_):
    cfg, db, out = load_config(), open_db(), []
    cutoff = (date.today() - timedelta(days=STALE_DAYS)).isoformat()
    for p in cfg["products"]:
        sizes = []
        for size, usual in p["regular_prices"].items():
            stores, latest = daily(db, p["id"], size), []
            for s, days in stores.items():
                r = days[max(days)]
                latest.append({"store": s, "price": r["price"], "regular": r["regular"], "shipping": r["shipping"], "free_shipping_over": r["free_over"],
                               "checked_at": r["checked_at"], "stale": r["day"] < cutoff, "url": r["url"]})
            latest.sort(key=lambda x: (x["stale"], x["price"] + (x["shipping"] or 0)))
            sizes.append({"size_oz": float(size), "regular": usual, "stores": latest,
                          "history": {s: [[d, r["price"]] for d, r in days.items()] for s, days in stores.items()}})
        out.append({"id": p["id"], "name": p["name"], "sizes": sizes})
    tmp = HERE / "prices.json.tmp"
    tmp.write_text(json.dumps({"updated_at": now().isoformat(timespec="seconds"), "currency": "USD", "products": out},
                              ensure_ascii=False, indent=1), encoding="utf-8")
    tmp.replace(HERE / "prices.json")
    cols = "day,product,size,store,price,regular,shipping,free_over,status,reason,title,checked_at"
    with open(HERE / "prices.csv", "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(cols.split(","))
        w.writerows(tuple(r) for r in db.execute(f"SELECT {cols} FROM prices ORDER BY day,product,size,store"))
    print("Wrote prices.json and prices.csv")


def cmd_report(_):
    cfg, db = load_config(), open_db()
    print(f"{'Product':<46}{'Days':>5}{'Stores':>8}{'Days prices differ':>20}{'Biggest gap':>13}{'Low-high':>14}")
    tot = diff = 0
    for p in cfg["products"]:
        for size in p["regular_prices"]:
            by_day = {}
            for s, days in daily(db, p["id"], size).items():
                for d, r in days.items():
                    by_day.setdefault(d, {})[s] = r["price"]
            if not by_day:
                continue
            both = [v for v in by_day.values() if len(v) > 1]
            gaps = [max(v.values()) - min(v.values()) for v in both]
            n = sum(g >= 1 for g in gaps)
            tot, diff = tot + len(both), diff + n
            allp = [x for v in by_day.values() for x in v.values()]
            print(f"{p['name'][:35] + ', ' + size + ' oz':<46}{len(by_day):>5}{len({s for v in by_day.values() for s in v}):>8}"
                  f"{f'{n} of {len(both)}':>20}{'$%.2f' % max(gaps, default=0):>13}{f'${min(allp):g}-${max(allp):g}':>14}")
    if tot:
        print(f"\nStores disagreed by $1 or more on {diff} of {tot} comparisons ({100 * diff / tot:.0f}%).")


def main():
    load_env()
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("check"); sub.add_parser("export"); sub.add_parser("report")
    i = sub.add_parser("import")
    i.add_argument("file")
    c = sub.add_parser("collect")
    c.add_argument("--force", action="store_true", help="check again today (charged again)")
    c.add_argument("--wait", type=float, default=60, help="minutes to wait")
    a = ap.parse_args()
    {"check": cmd_check, "import": cmd_import, "collect": cmd_collect, "export": cmd_export, "report": cmd_report}[a.cmd](a)


if __name__ == "__main__":
    main()
