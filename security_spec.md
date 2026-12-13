# Especificação de Segurança (Security Specification) — Tem de Tudo Auto Peças e Serviços LTDA

## 1. Modelo de Autorização e Invariantes de Dados

### 1.1 Autorização Administrativa Verificável (`isAdmin()`)
- **Identidade Verificada**: Nenhuma permissão administrativa é concedida com base em dados enviados pelo cliente no payload.
- **Regra de Verificação**:
  - `request.auth != null`
  - `request.auth.token.email_verified == true` (Impede ataques de *Email Spoofing* com contas não verificadas)
  - `request.auth.token.email == 'gabriel.gold1709@gmail.com' || exists(/databases/$(database)/documents/admins/$(request.auth.uid))`
- **Coleção `/admins/{adminId}`**:
  - Leitura individual (`get`): Permitida apenas ao próprio usuário autenticado (`request.auth.uid == adminId`) ou a um `isAdmin()`.
  - Listagem, criação, atualização e exclusão (`list`, `create`, `update`, `delete`): Restritas exclusivamente a `isAdmin()`, exigindo `isValidId(adminId)`, `isValidAdmin(incoming())` e `incoming().uid == adminId`.

### 1.2 Proteção de PII, Criação Validada e Integridade Histórica (`/solicitacoes_orcamento/{solicitacaoId}`, `/orders/{orderId}` e `/erp_metadata/quote_counter`)
- **Isolamento Total de Leitura (`get` / `list`)**:
  - Visitantes não autenticados e usuários autenticados sem privilégio `isAdmin()` **NÃO PODEM** executar `get` nem `list` em `/solicitacoes_orcamento` ou `/orders`. Isso protege nomes de clientes, números de WhatsApp, cidades, placas, chassis e histórico de cotações.
- **Criação de Orçamentos Estritamente Validada (`create`)**:
  - Em produção com Service Account (Vercel Blaze), o envio passa prioritariamente por `POST /api/quotes/submit` (Firebase Admin SDK no servidor).
  - Em ambientes Starter Tier / Preview sem IAM de servidor, o SDK cliente grava diretamente sob validação rigorosa de schema: chaves estritamente permitidas (`hasOnly`), `status == 'pendente'`, `data_criacao == request.time`, `items` limitado a `1..100` com `unitPrice == 0` no elemento inicial, e campos financeiros/ERP bloqueados na criação.
- **Contador Sequencial Monotônico (`/erp_metadata/quote_counter`)**:
  - Permite `get` pontual apenas para `docId == 'quote_counter'` (nunca `list`), `create` apenas iniciando em `lastCode == 1` (ou admin), e `update` estritamente monotônico (`incoming().lastCode == existing().lastCode + 1`, afetando apenas `['lastCode', 'updatedAt']`), bloqueando decrementos, saltos, campos fantasmas e exclusões (`allow delete: if false`).
- **Atualização Restrita a Administradores (`update`) e Contrato ERP de 12 Etapas**:
  - Apenas `isAdmin()` pode atualizar pedidos e solicitações de orçamento.
  - Em `/solicitacoes_orcamento`:
    - `data_criacao`, `origem`, `origin` e `idempotencyKey` são imutáveis após a criação.
    - Estados suportados: `['pendente', 'em_atendimento', 'proposta_enviada', 'aprovado', 'concluido', 'cancelado']`.
    - Campos opcionais do ciclo comercial do ERP: `protocolo`, `cityState`, `vehicle`, `rawPartsText`, `items`, `proposta`, `observacoes`, `valor_total`, `proposta_enviada_em`, `proposta_enviada_canal` (`whatsapp|email|telefone|presencial`), `aprovado_em`, `venda_id`, `updatedAt`.
    - Bloqueio de estado terminal: registros com `existing().status` em `'concluido'` ou `'cancelado'` não podem sofrer alterações subsequentes via SDK cliente.
  - Em `/orders`:
    - `id`, `protocol`, `createdAt` são imutáveis.
    - Estados suportados: `['Pendente de Cotação', 'Em Atendimento', 'Proposta Enviada', 'Aprovado', 'Concluído', 'Cancelado']`.
    - Bloqueio de estado terminal: registros `'Concluído'` ou `'Cancelado'` são imutáveis.
- **Proteção Absoluta Contra Exclusão de Histórico (`delete`)**:
  - `allow delete: if false;` em `/solicitacoes_orcamento/{solicitacaoId}`, `/orders/{orderId}` e `/erp_metadata/{docId}`. Cancelamentos devem ocorrer exclusivamente por transição lógica de status (`'cancelado'` / `'Cancelado'`).

### 1.3 Catálogo de Produtos (`/products/{productId}`)
- **Leitura Pública**: `allow get: if isValidId(productId)` e `allow list: if true`.
- **Escrita Exclusiva de Administrador**: `create` e `update` exigem `isAdmin()` além de `isValidProduct(incoming())` (com `stock >= 0`, impedindo estoque negativo).
- **Proteção de Estoque na Exclusão**: `delete` exige `isAdmin() && isValidId(productId) && existing().stock == 0`, impedindo exclusão acidental de itens com saldo em estoque.

### 1.4 Diagnóstico de Conectividade (`/test/{testId}`)
- Apenas `allow get: if testId == 'connection'`. Nenhuma operação de escrita ou listagem é permitida.

### 1.5 Backend Autoritativo de Orçamentos (`POST /api/quotes/submit`) e Coleções Internas
- **Execução no Servidor (Firebase Admin SDK) com Fallback Seguro no Navegador**:
  - Em ambientes com credenciais de servidor configuradas, toda criação definitiva passa por `POST /api/quotes/submit` (serverless function em `api/quotes/submit.ts` na Vercel e rota equivalente no Express `server.ts`), usando `firebase-admin` exclusivamente no servidor. Nenhuma credencial privada entra no bundle frontend.
  - Em ambientes Starter Tier / Preview sem IAM de servidor, a transação atômica no navegador aloca `#COT-0001` em `/erp_metadata/quote_counter` e grava `solicitacoes_orcamento` + `orders` sob as regras do Firestore.
- **Rate Limiting Persistente e Extração Segura de IP**:
  - Os limites por IP confiável (`x-vercel-forwarded-for`/`x-real-ip` na Vercel ou `socket.remoteAddress`, nunca confiando cegamente em `X-Forwarded-For` enviado pelo cliente) e por telefone normalizado são persistidos transacionalmente em `/quote_rate_limits/{bucketKey}` usando hashes SHA-256 com salt (`QUOTE_RATE_LIMIT_SALT`).
- **Idempotência Persistente e Transação Atômica**:
  - Chaves de idempotência (`Idempotency-Key` ou fingerprint canônico diário) são travadas em `/quote_idempotency/{idempotencyKey}` na mesma transação Firestore que grava `/solicitacoes_orcamento/{requestId}` e `/orders/{requestId}`.
  - O servidor só retorna `{ ok: true, persisted: true, requestId, protocol, confirmedAt }` após o commit real no Firestore.
- **Bloqueio Total a Clientes nas Coleções Internas**:
  - `/quote_idempotency/{idempotencyKey}` e `/quote_rate_limits/{bucketKey}` têm `allow read, write: if false;` nas Firestore Rules — inacessíveis a qualquer cliente web/mobile, somente via Firebase Admin SDK no servidor.

---

## 2. "Dirty Dozen" — Payloads Adversariais Bloqueados
1. **Scraping / Listagem Pública de Orçamentos (`list` em `/solicitacoes_orcamento` ou `/orders` sem Admin)** -> `PERMISSION_DENIED`.
2. **Consulta Individual de Pedido de Terceiro por Visitante (`get` em `/orders/ORD-123` sem Admin)** -> `PERMISSION_DENIED`.
3. **Bypass do Gateway por Escrita Pública Direta (`create` anônimo ou de usuário comum em `/solicitacoes_orcamento` ou `/orders`)** -> `PERMISSION_DENIED`.
4. **Sabotagem de Status por Visitante (`update` em `/solicitacoes_orcamento/ID` alterando `status` para `'cancelado'`)** -> `PERMISSION_DENIED`.
5. **Exclusão Física de Histórico Comercial (`delete` em `/solicitacoes_orcamento/ID` ou `/orders/ID`, mesmo por Admin)** -> `PERMISSION_DENIED`.
6. **Adulteração Pública de Catálogo ou Exclusão de Produto com Saldo em Estoque (`create`/`update`/`delete` sem Admin ou `delete` com `stock > 0`)** -> `PERMISSION_DENIED`.
7. **Spoofing de E-mail Administrativo (`email == 'gabriel.gold1709@gmail.com'` mas `email_verified == false`)** -> `PERMISSION_DENIED`.
8. **Auto-atribuição de Papel Admin (`create` em `/admins/attackerUid` por usuário comum)** -> `PERMISSION_DENIED`.
9. **Injeção de Campo Fantasma (*Shadow Field*) na Raiz ou nos Mapas `cliente` / `veiculo`** -> `PERMISSION_DENIED`.
10. **Adulteração de Campos Imutáveis ou de Registro Concluído (`update` alterando `origem`, `idempotencyKey`, `data_criacao` ou editando status após `'concluido'`)** -> `PERMISSION_DENIED`.
11. **Estoque Negativo ou Payload Acima do Limite (`stock: -1` em `/products` ou `peca_solicitada` com > 4000 caracteres)** -> `PERMISSION_DENIED`.
12. **Disparo de Honeypot, Spoofing de `X-Forwarded-For`, Content-Type Inválido, Excesso de Rate-Limit Persistente ou Acesso Direto a `/quote_rate_limits` e `/quote_idempotency`** -> Rejeitado com HTTP `400` / `415` / `429` ou `PERMISSION_DENIED`.
