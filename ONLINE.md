# Put ClearWorth online

These steps put the `demo` branch on a small rented server, at an address like `https://clearworth.me`. Everyone who visits can open a demo account with made-up data. Nobody can sign up for a real account, and no Plaid keys are used, so nobody can connect a real bank.

You need a server and a web address. The steps use Azure, which has a [student offer](https://azure.microsoft.com/en-us/free/students/) with $100 of credit for 12 months and no credit card. Any server with Ubuntu works the same way from step 3 on.

Run the commands one block at a time. Where you see `CAPITALS`, put in your own value.

## 1. Create the server

In the [Azure portal](https://portal.azure.com), choose **Virtual machines**, then **Create**:

| Setting | Choose |
| --- | --- |
| Image | Ubuntu Server 24.04 LTS, x64 |
| Size | `B1ms` (2 GB of memory), or the cheapest one on offer with at least 2 GB |
| Authentication type | SSH public key, and let Azure make a new key pair |
| Username | `azureuser` |
| Inbound ports | SSH (22), HTTP (80) and HTTPS (443) |
| Disk | Standard SSD |

Azure offers the key as a `.pem` file once, when it creates the server. Save it, because you can't get in without it, and never put it in the project folder.

In December 2026, `B1ms` in the East US region came to about $21 a month with its disk and address, so $100 lasts between 4 and 5 months. A size with 4 GB was about $34. Check the price Azure shows you. When the credit runs out, Azure turns the server off unless you upgrade to a paid plan.

**Ports.** 80 and 443 are open to everyone. Port 22 is how you log in, so limit it to yourself: open the server's **Networking** page, edit the SSH rule, and set its source to **My IP address**. Change it again when your own address changes. Open nothing else.

## 2. Point the web address at it

Copy the server's **public IP address** from its page in Azure. Where you registered the web address, add one DNS record:

| Type | Name | Value |
| --- | --- | --- |
| A | `@` | the server's IP address |

- Remove any other A or AAAA record for the same name.
- If the DNS service offers to proxy or speed up the site, such as Cloudflare's orange cloud, turn that off. All visitors would seem to come from that service and share one limit.

It can take from a few minutes to a few hours. It is ready when this shows the server's address, on your own computer:

```
nslookup clearworth.me
```

## 3. Log in and install Docker

On your own computer, in PowerShell:

```
ssh -i PATH_TO_THE_PEM_FILE azureuser@SERVER_IP
```

Everything from here on is typed in that window, on the server. First add 2 GB of swap, which is disk space used as spare memory while the site is built:

```
sudo fallocate -l 2G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

Then install Docker, with the commands from [its own guide](https://docs.docker.com/engine/install/ubuntu/):

```
sudo apt update
sudo apt install -y ca-certificates curl git
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
```

```
sudo tee /etc/apt/sources.list.d/docker.sources <<END
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: $(. /etc/os-release && echo "${UBUNTU_CODENAME:-$VERSION_CODENAME}")
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
END
```

```
sudo apt update
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo usermod -aG docker $USER
exit
```

The last line logs you out, because the permission to use Docker starts at your next login. Log in again with the same `ssh` command.

## 4. Get the code and make its settings

```
git clone --branch demo https://github.com/yash8mehra/ClearWorth.git clearworth
cd clearworth
python3 scripts/setup_env.py
nano .env
```

`setup_env.py` made a new `.env` with secrets of its own. Never copy the one from your computer: a server that strangers can reach shouldn't hold the keys to your own data.

In `nano`, remove the `# ` in front of these three lines at the bottom, and fill in your own values. Save with Ctrl+O and Enter, and leave with Ctrl+X.

```
COMPOSE_FILE=docker-compose.yml:docker-compose.online.yml
SITE_URL=https://clearworth.me
CONTACT_EMAIL=YOUR_PUBLIC_CONTACT_ADDRESS
```

- `COMPOSE_FILE` adds https and the other things that a public copy needs.
- `SITE_URL` starts with `https://` and has no slash at the end.
- `CONTACT_EMAIL` is shown to everyone on the privacy page. It is only written in this file on the server, not in the code on GitHub.

Leave the Plaid lines empty.

## 5. Start it

Only do this once step 2 shows the right address. The certificate for https can't be made before that, and too many failed tries block new ones for a while.

```
docker compose up --build -d --wait
```

The first time takes several minutes. Then open your address and try a demo account. If the page doesn't open, this says why:

```
docker compose logs proxy --tail 30
```

Check once that visitors are told apart. After opening the site, run:

```
docker compose logs web --tail 5
```

The lines should start with your own public address, the one that <https://ifconfig.me> shows you. If they start with `172.` instead, all visitors share one limit, and something in front of the server hides who they are.

The site starts again by itself when the server restarts.

## Update it

After pushing a change to `demo`, on the server:

```
cd ~/clearworth
sh scripts/backup.sh
git pull
docker compose up --build -d --wait
docker image prune -f
```

Every month or so, also update the server and the programs that the site is built on:

```
sudo apt update && sudo apt upgrade -y
docker compose build --pull
docker compose pull --ignore-buildable
docker compose up -d --wait
```

If `/var/run/reboot-required` exists after that, run `sudo reboot`.

## Back it up

This saves a copy of the database in `~/backups` and deletes copies older than 7 days:

```
cd ~/clearworth
sh scripts/backup.sh
```

To do it every night at 4, run `crontab -e` and add this line at the end:

```
0 4 * * * sh $HOME/clearworth/scripts/backup.sh >> $HOME/backup.log 2>&1
```

Those copies are lost if the server is. To keep one on your own computer, run this there, in PowerShell:

```
scp -i PATH_TO_THE_PEM_FILE "azureuser@SERVER_IP:backups/*.dump" .
```

They hold what people put in their accounts, so keep them out of the project folder, and delete them after 7 days, which is what the privacy page promises.

### Go back to a backup

This replaces everything in the database with what was in the backup. On a new server, do steps 3 to 5 first.

```
cd ~/clearworth
ls ~/backups
```

```
docker compose stop proxy web api worker scheduler
docker compose exec -T db dropdb -U postgres --force clearworth
docker compose exec -T db createdb -U postgres clearworth
docker compose exec -T db pg_restore -U postgres -d clearworth --exit-on-error < ~/backups/BACKUP_FILE
docker compose up -d --wait
```

## Look after it

- **Visits:** `docker compose exec api python -m app.visits`
- **Disk space:** `df -h /`
- **Stop the site:** `docker compose down`. The data stays. Never add `--volumes`, which deletes it.
- **Stop paying:** a server that is only shut down from the inside still costs money. Choose **Stop** in the Azure portal, and delete the server, its disk and its address when you are done for good.
