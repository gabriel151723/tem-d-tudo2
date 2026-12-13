# Guia Simples — O que conferir na Vercel e no ERP

Tudo o que podia ser feito aqui dentro do site **Tem de Tudo** já foi finalizado, testado e protegido (incluindo as regras de segurança no banco de dados e a remoção da tela pedindo chaves aqui no chat).

Abaixo estão **apenas** os passos rápidos fora deste chat, para quando você publicar o site oficial na Vercel ou revisar o ERP (`gestao-tem-de-tudo`):

---

## 1. Na sua conta da Vercel (quando for publicar o site oficial)

Entre no projeto na Vercel → **Settings** → **Environments** (ou **Environment Variables**) e cadastre:

1. `FIREBASE_PROJECT_ID` — ID do projeto Firebase (`amazing-descent-8bvhw`).
2. `FIREBASE_DATABASE_ID` — Nome do banco Firestore (`ai-studio-mangueirasengenh-32e9732f-8e30-4eaf-bc45-b518026cd7f1`).
3. `FIREBASE_API_KEY` — Chave Web do aplicativo Firebase (disponível nas configurações do projeto no Firebase Console; permite gravação direta pelo navegador no plano Starter, já gerando `#COT-0001` e itens estruturados do ERP).
4. `FIREBASE_APP_ID` — ID do aplicativo Web Firebase (disponível no Firebase Console).
5. `APP_URL` — O endereço oficial do seu site (ex.: `https://seusite.com.br`).
6. `QUOTE_RATE_LIMIT_SALT` — Qualquer frase longa e secreta para proteger contra spam.
7. `VITE_GTM_ID` *(opcional)* — ID do Google Tag Manager (ex.: `GTM-XXXXXXX`) caso queira ativar o tracking de eventos no `dataLayer`.

*(Os dois caminhos — navegador no plano Starter e servidor com `FIREBASE_SERVICE_ACCOUNT_JSON` no plano Blaze — compartilham o mesmo contador `/erp_metadata/quote_counter`, geram `#COT-0001`, `#COT-0002`... e gravam os itens estruturados `PC-AV-01` / `SVR-AV-01` prontos para o ERP. Em caso de falha temporária de conexão, a tela amarela exibe `Aguardando código`.)*

Depois de salvar, faça um **Redeploy** na aba **Deployments** para o site assumir as variáveis.

---

## 2. No sistema administrativo / ERP (`gestao-tem-de-tudo`)

Como o ERP fica em outro projeto fora deste chat, confirme apenas 3 pontos nele:

1. **Cancelar em vez de apagar:** As novas regras do banco bloqueiam apagar orçamentos para evitar perda de histórico. O ERP deve sempre mudar o status para `Cancelado` / `cancelado` (nunca deletar o documento).
2. **Não sobrescrever campos do site:** Ao atualizar um orçamento vindo do site, o ERP deve usar atualização parcial (`updateDoc` ou `merge: true`) preservando `origem`, `idempotencyKey` e `data_criacao`.
3. **Teste real de ponta a ponta:** Faça um pedido de teste no site, confirme se ele aparece no ERP, monte uma proposta, teste o botão do WhatsApp e conclua a venda para confirmar a baixa de estoque.
