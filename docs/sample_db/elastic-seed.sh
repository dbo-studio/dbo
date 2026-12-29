#!/bin/sh
# Loads sample data into an Elasticsearch or OpenSearch cluster. It replaces the shop-* sample indices.
# Usage: docs/sample_db/elastic-seed.sh [url]   (default http://localhost:49208)
set -eu

URL="${1:-http://localhost:49208}"

send() { # method path [body]
  curl -fsS -X "$1" "$URL$2" -H 'content-type: application/json' ${3:+--data-binary "$3"} >/dev/null
}

for index in shop-products shop-orders; do
  curl -sS -X DELETE "$URL/$index" >/dev/null
done

send PUT /shop-products '{"settings":{"number_of_replicas":0},"mappings":{"properties":{
  "name":{"type":"text","fields":{"keyword":{"type":"keyword"}}},"category":{"type":"keyword"},
  "price":{"type":"scaled_float","scaling_factor":100},"stock":{"type":"integer"},"tags":{"type":"keyword"},
  "dimensions":{"properties":{"width":{"type":"float"},"height":{"type":"float"}}}}}}'

send PUT /shop-orders '{"settings":{"number_of_replicas":0},"mappings":{"properties":{
  "customer":{"type":"text","fields":{"keyword":{"type":"keyword"}}},"city":{"type":"keyword"},"status":{"type":"keyword"},
  "total":{"type":"double"},"created_at":{"type":"date"},"location":{"type":"geo_point"},
  "items":{"type":"nested","properties":{"product":{"type":"keyword"},"quantity":{"type":"integer"}}}}}}'

awk 'BEGIN {
  split("Desk Lamp|Oak Chair|Steel Kettle|Wool Blanket|Ceramic Mug|Standing Desk", name, "|")
  split("lighting|furniture|kitchen|textile|kitchen|furniture", category, "|")
  for (i = 1; i <= 60; i++) {
    k = i % 6 + 1
    printf "{\"index\":{\"_index\":\"shop-products\",\"_id\":\"%d\"}}\n", i
    printf "{\"name\":\"%s %d\",\"category\":\"%s\",\"price\":%.2f,\"stock\":%d,\"tags\":[\"%s\",\"batch-%d\"],\"dimensions\":{\"width\":%d,\"height\":%d}}\n", \
      name[k], i, category[k], 5 + (i * 37 % 200) + 0.99, i * 13 % 90, category[k], i % 4, 10 + i % 30, 5 + i % 50
  }
  split("Paris|Rome|Berlin|Madrid|Lisbon", city, "|")
  split("48.85,2.35|41.90,12.49|52.52,13.40|40.41,-3.70|38.72,-9.13", place, "|")
  split("new|paid|shipped|cancelled", status, "|")
  split("Alice Smith|Bob Stone|Carla Diaz|Deniz Kaya|Eva Novak", customer, "|")
  for (i = 1; i <= 500; i++) {
    k = i % 5 + 1
    printf "{\"index\":{\"_index\":\"shop-orders\",\"_id\":\"%d\"}}\n", i
    printf "{\"customer\":\"%s\",\"city\":\"%s\",\"location\":\"%s\",\"status\":\"%s\",\"total\":%.2f,\"created_at\":\"2025-%02d-%02dT%02d:00:00Z\",\"items\":[{\"product\":\"%d\",\"quantity\":%d}]}\n", \
      customer[i * 7 % 5 + 1], city[k], place[k], status[i * 3 % 4 + 1], 10 + (i * 91 % 700) / 2, i % 12 + 1, i % 28 + 1, i % 24, i % 60 + 1, i % 3 + 1
  }
}' | curl -fsS -X POST "$URL/_bulk?refresh=true" -H 'content-type: application/x-ndjson' --data-binary @- | grep -q '"errors":false'

send POST /_aliases '{"actions":[
  {"add":{"index":"shop-orders","alias":"orders"}},
  {"add":{"index":"shop-orders","alias":"paid-orders","filter":{"term":{"status":"paid"}}}}]}'

echo "Seeded $URL: shop-products (60), shop-orders (500), aliases orders and paid-orders"
