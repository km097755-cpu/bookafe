# deploy/ — Chatwoot + OpenProject com HTTPS

Stack pronta para um servidor Linux com Docker. Testada de ponta a ponta (subida do zero, banco criado, as duas aplicações respondendo).

| Serviço | Para que serve | Imagem | Endereço |
|---|---|---|---|
| **Chatwoot** | Atendimento (chat do site, WhatsApp, e-mail, Instagram) | `chatwoot/chatwoot:v4.20.2` | `https://CHATWOOT_DOMAIN` |
| **OpenProject** | Gestão de projetos (Gantt, kanban, tarefas) | `openproject/openproject:17` | `https://OPENPROJECT_DOMAIN` |
| **Caddy** | HTTPS automático (Let's Encrypt) | `caddy:2-alpine` | portas 80 e 443 |

```
deploy/
├── generate-secrets.sh     # cria os .env com segredos aleatórios
├── up.sh                   # sobe tudo na ordem certa
├── backup.sh               # backup criptografado de tudo (+ envio opcional à nuvem)
├── backup.env.example      # configuração do backup (senha, retenção, nuvem)
├── chatwoot/               # docker-compose.yml + .env.example
├── openproject/            # docker-compose.yml + .env.example
└── caddy/                  # docker-compose.yml + Caddyfile + .env.example
```

## Requisitos

- Servidor Linux com **4 GB de RAM** (mínimo realista; em teste, as duas aplicações usaram cerca de 2,7 GB), 2 vCPU e 20 GB de disco.
- Docker 24+ com o plugin `docker compose`.
- Dois nomes de domínio (ou subdomínios) com registro DNS **tipo A** apontando para o IP do servidor, **antes** de subir. Sem isso o Caddy não consegue emitir o certificado.
- Portas 80 e 443 abertas no firewall.

## Subir em 4 comandos

```bash
cd deploy
./generate-secrets.sh atendimento.seudominio.com.br projetos.seudominio.com.br voce@seudominio.com.br
./up.sh
```

O primeiro `up.sh` demora alguns minutos: o Chatwoot cria o banco e o OpenProject faz a carga inicial. Para testar sem domínio e sem HTTPS, rode `./up.sh --sem-https` e acesse `http://127.0.0.1:3000` (Chatwoot) e `http://127.0.0.1:8080` (OpenProject; neste caso ajuste `OPENPROJECT_HOST__NAME=localhost:8080` e `OPENPROJECT_HTTPS=false` no `openproject/.env`).

## Primeiro acesso

- **Chatwoot:** abra `https://CHATWOOT_DOMAIN/` e crie a conta de administrador. Depois mude `ENABLE_ACCOUNT_SIGNUP=false` em `chatwoot/.env` e rode `docker compose -f chatwoot/docker-compose.yml up -d` para ninguém mais se cadastrar.
- **OpenProject:** entre com `admin` / `admin`. A tela obriga a trocar a senha no primeiro login.
- **E-mail (SMTP):** o Chatwoot só envia convites e recuperação de senha depois que você preencher `SMTP_*` em `chatwoot/.env`. O OpenProject configura o e-mail pela interface (Administração → E-mails e notificações).

## Operação

```bash
# Ver o estado e os logs
docker ps
docker compose -f chatwoot/docker-compose.yml logs -f rails
docker compose -f openproject/docker-compose.yml logs -f

# Atualizar o Chatwoot: troque a tag da imagem em chatwoot/docker-compose.yml e rode
./up.sh        # o up.sh executa db:chatwoot_prepare, que aplica as migrações

# Parar tudo (os dados ficam nos volumes)
for d in caddy chatwoot openproject; do docker compose -f $d/docker-compose.yml down; done
```

Não use `down -v`: o `-v` apaga os volumes, ou seja, todos os dados.

## Backup automático

`backup.sh` gera **um único arquivo** com: dump do banco do Chatwoot, anexos do Chatwoot, os dois volumes do OpenProject e os `.env`. Ele criptografa (GPG AES-256), confere o pacote, apaga backups antigos e, se configurado, envia para a nuvem.

```bash
./backup.sh            # backup + envio à nuvem (se RCLONE_REMOTE estiver preenchido)
./backup.sh --local    # só guarda no servidor
```

- A senha de criptografia (`BACKUP_PASSPHRASE`) é gerada em `backup.env` pelo `generate-secrets.sh`. **Copie-a para um cofre de senhas fora do servidor.** Sem ela o backup não abre, e se o servidor morrer a senha morre junto.
- **O OpenProject fica parado durante a cópia** (cerca de 10 a 60 segundos) para o banco embutido ficar consistente. Agende para a madrugada. O Chatwoot continua no ar. Em teste, o OpenProject levou cerca de 1 minuto para responder de novo depois de religar.
- O envio à nuvem é recusado se não houver `BACKUP_PASSPHRASE`, porque o pacote contém todos os segredos.
- Por padrão guarda 7 dias no servidor e 30 dias na nuvem (`RETENTION_DAYS` e `REMOTE_RETENTION_DAYS`).

**Nuvem (opcional):** instale o [`rclone`](https://rclone.org/install/) no servidor (sem ele, o script tenta usar a imagem Docker `rclone/rclone`) e preencha em `backup.env` o `RCLONE_REMOTE` e as variáveis `RCLONE_CONFIG_NUVEM_*`. Há um exemplo para Backblaze B2, Cloudflare R2 e AWS S3 no `backup.env.example`. Teste uma vez à mão e confira o arquivo no painel do provedor.

**Agendar todo dia às 3h:**
```bash
( crontab -l 2>/dev/null; echo '0 3 * * * cd /CAMINHO/deploy && ./backup.sh >> /var/log/deploy-backup.log 2>&1' ) | crontab -
```

## Restaurar um backup

Faça isto num servidor onde a stack já foi criada ao menos uma vez (`./up.sh`), para os volumes existirem. Num servidor novo, primeiro recoloque os `.env` (passo 1) e rode `./up.sh`; **não** rode `generate-secrets.sh`, que criaria segredos novos e os dados antigos ficariam ilegíveis.

```bash
cd deploy
# 1. Abrir o pacote (pede a senha, ou use passphrase-fd como no backup.sh)
mkdir restore && gpg -d backups/deploy-backup-AAAA-MM-DD_HHMMSS.tar.gpg | tar xf - -C restore
#    Servidor novo: tar xzf restore/envs.tar.gz   (devolve chatwoot/.env, openproject/.env, caddy/.env, backup.env)

CW_IMG=$(grep -m1 -E '^\s*image:' chatwoot/docker-compose.yml | awk '{print $2}')
OP_IMG=$(grep -m1 -E '^\s*image:' openproject/docker-compose.yml | awk '{print $2}')

# 2. Chatwoot: banco e anexos (isto SUBSTITUI os dados atuais)
docker compose -f chatwoot/docker-compose.yml stop rails sidekiq
gzip -dc restore/chatwoot-db.sql.gz | docker compose -f chatwoot/docker-compose.yml exec -T postgres \
  psql -U postgres -d chatwoot_production -q
gzip -dc restore/chatwoot-storage.tar.gz | docker run --rm -i --entrypoint tar \
  -v chatwoot_storage_data:/d $CW_IMG xf - -C /d
docker compose -f chatwoot/docker-compose.yml start rails sidekiq

# 3. OpenProject: esvazia e restaura os dois volumes
docker compose -f openproject/docker-compose.yml stop
for v in pgdata assets; do
  docker run --rm --entrypoint sh -v openproject_$v:/d $OP_IMG -c 'find /d -mindepth 1 -delete'
  gzip -dc restore/openproject-$v.tar.gz | docker run --rm -i --entrypoint tar \
    -v openproject_$v:/d $OP_IMG xf - -C /d
done
docker compose -f openproject/docker-compose.yml start

# 4. Limpar (a pasta restore/ contém dados e segredos em claro)
rm -rf restore
```

Testado: com uma tabela do Chatwoot apagada e os dois volumes do OpenProject esvaziados, estes comandos devolveram tudo (138 linhas da tabela, anexos e o banco do OpenProject, que subiu sem recriar o cluster).

## Problemas conhecidos

| Sintoma | Causa e solução |
|---|---|
| OpenProject devolve `503` nos primeiros minutos | Normal: ele ainda está subindo. Aguarde 2 a 5 minutos. |
| OpenProject devolve `400 Invalid host_name configuration` | O host acessado é diferente de `OPENPROJECT_HOST__NAME`. Acesse pelo domínio configurado. |
| OpenProject cai em loop com `INSECURE SECRET_KEY_BASE` | A variável se chama `SECRET_KEY_BASE`, sem o prefixo `OPENPROJECT_`. |
| Caddy não emite o certificado | DNS ainda não aponta para o servidor, ou as portas 80/443 estão bloqueadas. Veja `docker compose -f caddy/docker-compose.yml logs`. |
| Chatwoot sobe, mas a tela fica em branco | `FRONTEND_URL` diferente do endereço acessado. |

## Limites desta configuração

- **OpenProject 17, não 18.** O repositório clonado (`opf/openproject`) está na versão de desenvolvimento 18.1.0, mas ainda não existe imagem Docker publicada da 18. Quando existir, troque a tag em `openproject/docker-compose.yml`.
- O OpenProject usa a imagem *all-in-one* com Postgres embutido, adequada para equipes pequenas e médias. Para uso pesado, adote a instalação com Postgres separado da documentação oficial.
- Nada aqui configura monitoramento, alertas de falha do backup ou firewall. Se o `cron` do backup falhar, ninguém é avisado: confira o log `/var/log/deploy-backup.log` de vez em quando.
- Os outros projetos analisados (AppFlowy, Cap, OpenWhispr, VoiceStudio, cal.diy, open-seo, Open-Generative-AI) não fazem parte desta pasta.
