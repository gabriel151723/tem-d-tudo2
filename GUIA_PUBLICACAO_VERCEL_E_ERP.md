# Guia Simples — O que conferir na Vercel e no ERP

Tudo o que podia ser feito aqui dentro do site **Tem de Tudo** já foi finalizado, testado e protegido (incluindo as regras de segurança no banco de dados e a remoção da tela pedindo chaves aqui no chat).

Abaixo estão **apenas** os passos rápidos fora deste chat, para quando você publicar o site oficial na Vercel ou revisar o ERP (`gestao-tem-de-tudo`):

---

## 1. Na sua conta da Vercel (quando for publicar o site oficial)

Entre no projeto na Vercel → **Settings** → **Environment Variables** e cadastre somente estas variáveis de servidor (não precisa mais de nenhuma variável `VITE_FIREBASE_*`):

1. `FIREBASE_PROJECT_ID` — ID do seu projeto Google Cloud / Firebase (o mesmo usado pelo ERP).
2. `FIREBASE_DATABASE_ID` — Nome do banco Firestore (deixe sem preencher se o seu ERP usa o banco padrão `(default)`).
3. `FIREBASE_SERVICE_ACCOUNT_JSON` — O conteúdo do arquivo JSON da conta de serviço do Firebase (ou, se preferir, preencha `FIREBASE_CLIENT_EMAIL` e `FIREBASE_PRIVATE_KEY` separados).
4. `APP_URL` — O endereço oficial do seu site (ex.: `https://seusite.com.br`).
5. `QUOTE_RATE_LIMIT_SALT` — Qualquer frase longa e secreta para proteger contra spam.

Depois de publicar, abra `https://seu-site/api/health` no navegador: se aparecer `"status": "ok"` e `"firebaseConfigured": true`, o site já está conectado ao banco.

---

## 2. No sistema administrativo / ERP (`gestao-tem-de-tudo`)

Como o ERP fica em outro projeto fora deste chat, confirme apenas 3 pontos nele:

1. **Cancelar em vez de apagar:** As novas regras do banco bloqueiam apagar orçamentos para evitar perda de histórico. O ERP deve sempre mudar o status para `Cancelado` / `cancelado` (nunca deletar o documento).
2. **Não sobrescrever campos do site:** Ao atualizar um orçamento vindo do site, o ERP deve usar atualização parcial (`updateDoc` ou `merge: true`) preservando `origem`, `idempotencyKey` e `data_criacao`.
3. **Teste real de ponta a ponta:** Faça um pedido de teste no site, confirme se ele aparece no ERP, monte uma proposta, teste o botão do WhatsApp e conclua a venda para confirmar a baixa de estoque.
