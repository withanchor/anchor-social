#!/bin/bash
# Saves the Monid API key for the api container, root-only.
# The owner runs this at their own terminal and pastes the key into a
# hidden prompt: it is never shown, logged or kept in shell history.
#   ssh -t root@<server> /opt/anchor-social/deploy/set-monid-key.sh
set -eu
umask 077
mkdir -p /etc/anchor-social
chmod 700 /etc/anchor-social
read -rsp 'Paste the Monid API key (it will not show), then press Enter: ' key
echo
key="${key//[$'\r\n ']/}"
if [ -z "$key" ]; then
  echo 'No key given; nothing saved.'
  exit 1
fi
printf 'MONID_API_KEY=%s\n' "$key" > /etc/anchor-social/monid.env.tmp
mv /etc/anchor-social/monid.env.tmp /etc/anchor-social/monid.env
chmod 600 /etc/anchor-social/monid.env
unset key
echo 'Saved to /etc/anchor-social/monid.env (root only). You can close this window.'
