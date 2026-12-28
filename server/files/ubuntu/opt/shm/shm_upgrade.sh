#!/bin/bash

./mysql_backup.sh

docker compose pull
docker compose up -d --force-recreate --remove-orphans
docker compose images

