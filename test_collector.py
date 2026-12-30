"""Offline test: a pretend DataForSEO server. Costs nothing. Run: python test_collector.py"""
import json, os, shutil, sqlite3, subprocess, sys, tempfile, threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
SRC = Path(__file__).resolve().parent
T = "Lancome Genifique Serum Ultimate"
state = {"posts": 0, "polls": {}, "tasks": {}, "macys": (108.0, 135.0)}

def it(seller, price, old=None, title=T, **k):
    return {"type": "google_shopping_serp", "title": title, "seller": seller, "price": price, "old_price": old, "currency": "USD",
            "delivery_info": {"delivery_message": "Free delivery"}, **k}

class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def out(self, tasks):
        b = json.dumps({"status_code": 20000, "tasks": tasks}).encode()
        self.send_response(200); self.end_headers(); self.wfile.write(b)
    def do_POST(self):
        res = []
        for t in json.loads(self.rfile.read(int(self.headers["Content-Length"]))):
            state["posts"] += 1; i = f"t{state['posts']}"; state["tasks"][i] = t
            res.append({"id": i, "status_code": 20100, "cost": .001})
        self.out(res)
    def do_GET(self):
        if self.path.endswith("user_data"):
            return self.out([{"status_code": 20000, "result": [{"money": {"balance": 50}}]}])
        i = self.path.rsplit("/", 1)[1]; n = state["polls"][i] = state["polls"].get(i, 0) + 1
        if n == 1: return self.out([{"id": i, "status_code": 40602, "status_message": "Task In Queue."}])
        items = [it("Poshmark", 89), it("Lancome", 89), it("Lancome", 65, delivery_info={"delivery_message": "Free delivery on $100+", "delivery_price": {"current": 100}}), it("Sephora", 135), it("Macy's", *state["macys"]),
                 {"type": "google_shopping_carousel", "items": [it("Ulta Beauty", 71.2, 89)]},
                 it("Nordstrom", 160, title=T + " $260 Value"), it("Nordstrom", 135, title=T + " Gift Set"), it("Nordstrom", 100),
                 it("Nordstrom Rack", 65), {"type": "related_searches", "items": None}]
        self.out([{"id": i, "status_code": 20000, "result": [{"items": items}]}])

srv = HTTPServer(("127.0.0.1", 0), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
tmp = Path(tempfile.mkdtemp())
for f in ("collector.py", "products.json"): shutil.copy(SRC / f, tmp)
env = {**os.environ, "DATAFORSEO_URL": f"http://127.0.0.1:{srv.server_port}", "DATAFORSEO_LOGIN": "x",
       "DATAFORSEO_PASSWORD": "y", "POLL_SECONDS": "0", "PYTHONIOENCODING": "utf-8", "NO_PROXY": "127.0.0.1"}
def run(*a):
    r = subprocess.run([sys.executable, "collector.py", *a], cwd=tmp, env=env, capture_output=True, text=True, encoding="utf-8")
    assert r.returncode == 0, r.stdout + r.stderr
    return r.stdout
def prices():
    p = json.loads((tmp / "prices.json").read_text(encoding="utf-8"))["products"][0]
    return {(s["store"], z["size_oz"]): s["price"] for z in p["sizes"] for s in z["stores"]}
def age():   # pretend everything collected so far happened a day earlier
    d = sqlite3.connect(tmp / "prices.db")
    for t in ("prices", "tasks"): d.execute(f"UPDATE {t} SET day=date(day,'-1 day')")
    d.commit(); d.close()

assert "$50.00" in run("check")
out = run("collect"); assert state["posts"] == 40 and "$0.0400" in out, out
# sizes come from regular prices; resale, sets, Rack and unknown prices are left out
assert prices() == {("Lancome.com", 1): 89, ("Lancome.com", .67): 65, ("Sephora", 1.7): 135, ("Macy's", 1.7): 108, ("Ulta Beauty", 1): 71.2}, prices()
assert "genifique at Nordstrom for $100" in out
z = json.loads((tmp / "prices.json").read_text(encoding="utf-8"))["products"][0]["sizes"][0]["stores"][0]
assert (z["shipping"], z["free_shipping_over"]) == (None, 100), z   # a free-shipping minimum is not a fee
assert "nothing new is charged" in run("collect") and state["posts"] == 40
age(); state["macys"] = (10.8, 135.0)
assert "Held: genifique 1.7 oz at Macy's" in run("collect"); assert prices()[("Macy's", 1.7)] == 108   # typo-like drop held
age(); run("collect"); assert prices()[("Macy's", 1.7)] == 10.8                                       # seen twice: accepted
print(run("report")); shutil.rmtree(tmp); print("All tests passed")
