#!/bin/sh
# Save a copy of the database in ~/backups, and delete copies older than 7 days, as the privacy
# page promises. ONLINE.md says how to run it every night and how to restore a copy.
set -eu
umask 077
cd "$(dirname "$0")/.."
mkdir -p ~/backups
file=~/backups/clearworth-$(date +%Y-%m-%d-%H%M).dump
# Under another name until it is complete, so a failed copy never looks like a good one.
docker compose exec -T db pg_dump -U postgres --format=custom clearworth > "$file.part"
mv "$file.part" "$file"
find ~/backups -name 'clearworth-*' -mtime +6 -delete
echo "Saved $file"
