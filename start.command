#!/bin/zsh
cd -- "${0:A:h}" || exit 1
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

python=.venv/bin/python
if command -v uv >/dev/null; then
  if [[ ! -x "$python" ]]; then
    echo "正在创建 Python 3.13 环境…"
    uv venv --python 3.13 .venv || exit 1
  fi
  uv pip install --python "$python" -r requirements.txt || exit 1
elif [[ ! -x "$python" ]]; then
  echo "请先安装 uv，再双击启动。安装说明见 https://docs.astral.sh/uv/"
  exit 1
fi

echo "正在启动心得卡配装计算器，使用期间请保留服务所在的终端窗口。"
exec "$python" app.py
