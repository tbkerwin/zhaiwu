#!/bin/bash
# 把 docs/ 构建产物同步到 Xcode 27 新工程 ZhaiwuApp/ZhaiwuApp/Resources/
# Xcode 27 自动同步会把 Resources/ 里的文件平铺复制进 .app 根目录，
# 因此这里把 assets/ 下的 js/css 也平铺到 Resources 根，index.html 引用不带路径。
# 用法：cd zhaiwu && npm run build && bash ios/sync-web.sh

set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SRC="$ROOT/docs"
DST="$ROOT/ios/ZhaiwuApp/ZhaiwuApp/Resources"

if [ ! -d "$SRC" ]; then
  echo "找不到 $SRC，请先在 zhaiwu/ 下 npm run build"
  exit 1
fi

rm -rf "$DST"
mkdir -p "$DST"

# index.html
cp "$SRC/index.html" "$DST/index.html"

# assets 下的 js/css/svg 平铺拷到 Resources 根
if [ -d "$SRC/assets" ]; then
  find "$SRC/assets" -type f \( -name "*.js" -o -name "*.css" -o -name "*.svg" -o -name "*.png" -o -name "*.json" \) -exec cp {} "$DST/" \;
fi

# icons（icon.svg 等）
if [ -d "$SRC/icons" ]; then
  cp "$SRC"/icons/* "$DST/" 2>/dev/null || true
fi
if [ -f "$SRC/icon.svg" ]; then
  cp "$SRC/icon.svg" "$DST/"
fi

# 改写 index.html：
# 1) /zhaiwu/assets/xxx.js → xxx.js（平铺引用）
# 2) 移除 manifest / apple-touch-icon / SW（WKWebView 不需要）
sed -i '' 's|/zhaiwu/assets/||g' "$DST/index.html"
sed -i '' '/manifest/d; /apple-touch-icon/d; /mobile-web-app-capable/d; /serviceWorker/d' "$DST/index.html"

echo "已同步 Web 资源到 $DST："
ls "$DST"
