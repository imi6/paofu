#!/usr/bin/env bash
# Invoked once by the official MySQL entrypoint against the empty local volume.
(
  set -eu
  for value in "$MYSQL_ROOT_PASSWORD" "$PAOFU_APP_PASSWORD" "$PAOFU_MIGRATION_PASSWORD"; do
    if [[ ! $value =~ ^[a-zA-Z0-9_-]{24,128}$ ]]; then
      echo 'Use separate 24-128 character random alphanumeric/base64url MySQL passwords.' >&2
      exit 1
    fi
  done
  if [[ $MYSQL_ROOT_PASSWORD == "$PAOFU_APP_PASSWORD" || $MYSQL_ROOT_PASSWORD == "$PAOFU_MIGRATION_PASSWORD" || $PAOFU_MIGRATION_PASSWORD == "$PAOFU_APP_PASSWORD" ]]; then
    echo 'MySQL passwords must be different.' >&2
    exit 1
  fi
  MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql --protocol=socket --socket=/var/run/mysqld/mysqld.sock --user=root --database=paofu <<SQL
CREATE USER 'paofu_app'@'localhost' IDENTIFIED BY '$PAOFU_APP_PASSWORD';
CREATE USER 'paofu_migrate'@'localhost' IDENTIFIED BY '$PAOFU_MIGRATION_PASSWORD';
GRANT SELECT, INSERT, UPDATE, DELETE ON paofu.* TO 'paofu_app'@'localhost';
GRANT SELECT, INSERT, CREATE, INDEX, REFERENCES, ALTER ON paofu.* TO 'paofu_migrate'@'localhost';
SQL
)
