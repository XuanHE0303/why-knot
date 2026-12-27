#!/bin/zsh
set -euo pipefail
cd "${0:A:h:h}"
app="$PWD/织否.app"
res="$app/Contents/Resources"
cache="${TMPDIR:-/tmp}/WhyKnotSwiftCache"
mkdir -p "$app/Contents/MacOS" "$res/workspace" "$cache/WhyKnot.iconset"
arch=$(uname -m)
swiftc -parse-as-library -module-cache-path "$cache" -target "$arch-apple-macosx13.0" -O desktop/main.swift -o "$app/Contents/MacOS/WhyKnot"
swiftc -module-cache-path "$cache" -target "$arch-apple-macosx13.0" -O document-text.swift -o "$app/Contents/MacOS/document-text"
cp -X "$app/Contents/MacOS/document-text" document-text
if [[ ! -f "$res/WhyKnot.icns" || desktop/icon.swift -nt "$res/WhyKnot.icns" ]]; then
  swiftc -module-cache-path "$cache" -target "$arch-apple-macosx13.0" desktop/icon.swift -o "$cache/RenderIcon"
  "$cache/RenderIcon" "$cache/WhyKnot.iconset"
  iconutil --convert icns "$cache/WhyKnot.iconset" --output "$res/WhyKnot.icns"
fi
cp -X desktop/Info.plist "$app/Contents/"
cp -X index.html brand.js wordmark.svg favicon.svg graph.js weave.js weave.css markdown.js robotics.json providers.mjs common.mjs chatgpt.mjs deepseek.mjs serve.mjs files.mjs webpages.mjs research.mjs "$res/workspace/"
plutil -lint "$app/Contents/Info.plist"
codesign --force --sign - --timestamp=none "$app"
codesign --verify --strict --verbose "$app"
echo "已生成 $app"
