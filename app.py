"""仅在本机运行，局面保存在浏览器。"""

import argparse
import logging
import threading
import time
import webbrowser
from pathlib import Path
from urllib.request import urlopen

from flask import Flask, jsonify, request, send_file
from rules import BOXES, CARDS, VARIANTS, WEIGHTS, SAMPLE, OBSERVED, box_bonus, VersionMismatch
from solver import solve
from board_review import review_board
from card_db import CARD_PATH, DB_VERSION, DATABASE, compile_library, parse_json
from trade import PRICES, SELL_PRICE
from lineup_lab.battle_sim import process as battle_request

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 1024 * 1024
app.json.ensure_ascii = False
lock = threading.Lock()
# 本机同一时间只运行一次搜索。仅提供当前请求的阶段与标量，不保存局面。
search_state = {}


@app.get("/")
def index():
    return app.send_static_file("index.html")


@app.get("/data")
def data():
    return jsonify(
        dbVersion=DB_VERSION,
        library=DATABASE,
        boxes=BOXES, prices=PRICES, sellPrice=SELL_PRICE,
        cards=CARDS,
        variants=VARIANTS,
        weights=WEIGHTS,
        sample=SAMPLE,
        observed=OBSERVED,
        bonus=box_bonus("聚光灯++", sum(OBSERVED.values()) + 3, 1),
    )


@app.get("/icons")
def icons():
    path = Path(__file__).with_name("local") / "icons.json"
    return send_file(path) if path.is_file() else jsonify({})


@app.errorhandler(413)
def request_too_large(_):
    return jsonify(error="请求超过 1 MiB，请精简自定义卡库并移除图片"), 413


@app.post("/card-library")
def card_library():
    if not request.is_json:
        return jsonify(error="请使用 JSON 输入"), 400
    try:
        payload = parse_json(request.get_data())
        if not isinstance(payload, dict) or set(payload) != {"cardOverrides"}:
            return jsonify(error="请仅提交 cardOverrides 对象"), 400
        return jsonify(compile_library(payload["cardOverrides"]).view())
    except ValueError as exc:
        return jsonify(error=str(exc) if not str(exc).isascii() else "卡库数据格式无效"), 400


@app.post("/battle")
def battle():
    """战斗试算只使用本次请求的数据，与配装搜索和训练独立。"""
    if not request.is_json:
        return jsonify(error="请使用 JSON 输入"), 400
    try:
        return jsonify(battle_request(parse_json(request.get_data())))
    except (ValueError, RecursionError) as exc:
        return jsonify(error=str(exc) if isinstance(exc, ValueError) else "模拟配置嵌套层数过多"), 400


@app.post("/review")
def review():
    if not request.is_json:
        return jsonify(error="请使用 JSON 输入"), 400
    try:
        return jsonify(review_board(parse_json(request.get_data())))
    except VersionMismatch as exc:
        return jsonify(error=str(exc)), 409
    except (ValueError, KeyError, TypeError, IndexError, AttributeError) as exc:
        message = str(exc) if isinstance(exc, ValueError) and not str(exc).isascii() else "请核对实盘输入"
        return jsonify(error=message), 400


@app.get("/progress/<uuid:token>")
def search_progress(token):
    return jsonify(search_state.get(str(token), {})), 200, {"Cache-Control": "no-store"}


@app.post("/solve")
def optimize():
    if not request.is_json:
        return jsonify(error="请使用 JSON 输入"), 400
    raw = request.get_data()
    if not lock.acquire(blocking=False):
        return jsonify(error="上次搜索仍在进行，请稍候"), 409
    token = request.headers.get("X-Search-Id")
    try:
        progress = (lambda state: search_state.update({token: state})) if token else None
        return jsonify(solve(parse_json(raw), progress=progress))
    except VersionMismatch as exc:
        return jsonify(error=str(exc)), 409
    except (ValueError, KeyError, TypeError, IndexError) as exc:
        msg = (
            str(exc)
            if isinstance(exc, ValueError) and not str(exc).isascii()
            else "输入无效，请检查机体、卡牌和格子"
        )
        return jsonify(error=msg), 400
    except Exception:
        app.logger.exception("Solver failure")
        return jsonify(error="求解结果未通过校验，请查看终端"), 500
    finally:
        search_state.pop(token, None)
        lock.release()


if __name__ == "__main__":
    from werkzeug.serving import is_running_from_reloader, run_simple

    logging.basicConfig(level=logging.INFO)
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=5187)
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args()
    url = f"http://127.0.0.1:{args.port}/"

    def page_ready():
        try:
            with urlopen(url, timeout=1) as page:
                return "心得卡配装".encode() in page.read(1024)
        except OSError:
            return False

    def open_when_ready():
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline:
            time.sleep(0.2)
            if page_ready():
                webbrowser.open(url)
                return
        logging.warning("启动较慢，请稍后手动打开 %s", url)

    if not args.no_browser and not is_running_from_reloader():
        if page_ready():
            webbrowser.open(url)
            raise SystemExit(0)
        threading.Thread(target=open_when_ready, daemon=True).start()
    # 静态文件会即时更新，服务也要同步重载 Python 规则和卡牌数据。
    run_simple(
        "127.0.0.1", args.port, app, threaded=True, use_reloader=True,
        extra_files=[str(CARD_PATH)],
    )
