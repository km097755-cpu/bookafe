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

## Backup (faça antes de qualquer atualização)

Guarde os três arquivos `.env` em um cofre de senhas. Eles não vão para o git (`.gitignore`). Sem o `SECRET_KEY_BASE` de cada serviço, os dados dos backups ficam ilegíveis.

```bash
mkdir -p backups

# Chatwoot: dump do banco
docker compose -f chatwoot/docker-compose.yml exec -T postgres \
  pg_dump -U postgres chatwoot_production | gzip > backups/chatwoot-$(date +%F).sql.gz

# Chatwoot: arquivos enviados (anexos)
docker run --rm -v chatwoot_storage_data:/d -v "$PWD/backups":/b alpine \
  tar czf /b/chatwoot-storage-$(date +%F).tgz -C /d .

# OpenProject: pare, copie os dois volumes e suba de novo (o banco é embutido)
docker compose -f openproject/docker-compose.yml stop
for v in pgdata assets; do
  docker run --rm -v openproject_$v:/d -v "$PWD/backups":/b alpine \
    tar czf /b/openproject-$v-$(date +%F).tgz -C /d .
done
docker compose -f openproject/docker-compose.yml start
```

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
- Nada aqui configura backup automático, monitoramento ou firewall. Os backups acima são manuais.
- Os outros projetos analisados (AppFlowy, Cap, OpenWhispr, VoiceStudio, cal.diy, open-seo, Open-Generative-AI) não fazem parte desta pasta.
