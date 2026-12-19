#!/bin/sh
set -eu

ENDPOINT="${S3_ENDPOINT_INTERNAL:-http://seaweedfs:8333}"
BUCKET="${S3_BUCKET:-oh-my-kno-local}"

echo "Waiting for SeaweedFS S3 at ${ENDPOINT}..."
i=0
until aws --endpoint-url "${ENDPOINT}" s3 ls >/dev/null 2>&1; do
  i=$((i + 1))
  if [ "$i" -ge 30 ]; then
    echo "Timed out waiting for SeaweedFS S3" >&2
    exit 1
  fi
  sleep 1
done

if ! aws --endpoint-url "${ENDPOINT}" s3api head-bucket --bucket "${BUCKET}" >/dev/null 2>&1; then
  echo "Creating bucket ${BUCKET}..."
  aws --endpoint-url "${ENDPOINT}" s3api create-bucket --bucket "${BUCKET}"
else
  echo "Bucket ${BUCKET} already exists."
fi

echo "Verifying HTTP Range CORS headers on ${ENDPOINT}/${BUCKET}..."
CORS_HEADERS=$(curl -fsSI -X OPTIONS "${ENDPOINT}/${BUCKET}/healthcheck.pdf" \
  -H "Origin: http://localhost:3000" \
  -H "Access-Control-Request-Method: GET" \
  -H "Access-Control-Request-Headers: Range")

echo "${CORS_HEADERS}" | grep -qi "Accept-Ranges: bytes"
echo "${CORS_HEADERS}" | grep -qi "Access-Control-Allow-Origin:"
echo "${CORS_HEADERS}" | grep -qi "Access-Control-Allow-Headers:"
echo "${CORS_HEADERS}" | grep -qi "Access-Control-Expose-Headers:"

echo "SeaweedFS S3 bucket and HTTP Range CORS headers verified."
