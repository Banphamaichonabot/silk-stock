#!/bin/sh
# รันชุดทดสอบทั้งหมด: sh run-all.sh
cd "$(dirname "$0")"
node backend.test.mjs; python3 shop.test.py; python3 stock.test.py
