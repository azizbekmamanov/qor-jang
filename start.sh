#!/usr/bin/env bash
# ❄️ Qor jang — serverni va internet tunnelini ishga tushiradi, linkni chiqaradi.
cd "$(dirname "$0")" || exit 1

# Matchni boshlash uchun nechta o'yinchi kerak (xohlasangiz o'zgartiring):
PLAYERS=5

echo "⛄ Server ishga tushmoqda ($PLAYERS o'yinchi kerak)..."
pkill -f "node server.js" 2>/dev/null
pkill -f "cloudflared tunnel" 2>/dev/null
sleep 1

MIN_PLAYERS=$PLAYERS node server.js >/tmp/qorjang-server.log 2>&1 &
sleep 1

echo "🌐 Internet tunneli ochilmoqda..."
cloudflared tunnel --url http://localhost:3000 >/tmp/qorjang-tunnel.log 2>&1 &

URL=""
for i in $(seq 1 25); do
  sleep 1
  URL=$(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' /tmp/qorjang-tunnel.log | head -1)
  [ -n "$URL" ] && break
done

echo ""
echo "=================================================="
if [ -n "$URL" ]; then
  echo "  ✅ TAYYOR! Shu linkni o'zingga va Nasibaga ber:"
  echo ""
  echo "     $URL"
  echo ""
  echo "  Ikkalangiz brauzerda ochib, ism yozib '▶️ Играть' bosing."
else
  echo "  ⚠️ Link topilmadi. /tmp/qorjang-tunnel.log ni tekshiring."
fi
echo "=================================================="
echo ""
echo "  To'xtatish uchun:  pkill -f 'node server.js'; pkill -f cloudflared"
