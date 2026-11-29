# ADR-006 — Atualização guiada pelas paróquias

- **Estado:** aceite
- **Data:** 2026-11-29

## Contexto

Quase nenhuma paróquia confirmou os horários desde a importação inicial. Pedir a cada uma que entre no painel (conta Google, registo nos *Acessos*) não funciona para quem não está à vontade com tecnologia, e nem todas as paróquias são proativas. O Arciprestado prefere gerir as atualizações: as paróquias dizem o que mudou e a equipa aplica.

## Decisão

1. **Página `/atualizar/`, sem login.** Um passo por ecrã, com linguagem de conversa e botões grandes: contactos, igrejas e capelas (incluindo onde já não há missa e as que faltam), e para cada uma a morada, os horários das missas e quando está aberta fora das missas; por fim, quem preenche (nome, telefone, ligação à paróquia) e o resumo. O que a pessoa escreve fica guardado no aparelho até enviar. Nunca vai para a cache nem para os motores de busca.
2. **Dois tipos de link.** Cada paróquia tem um link próprio, `/atualizar/<código>/`, com um código aleatório de 16 caracteres (80 bits), gerado no painel pelo administrador e enviado por WhatsApp. Gerar outro link invalida o anterior. Há também o link geral, `/atualizar/`, em que a pessoa escolhe a paróquia; esses envios ficam marcados para serem confirmados com a paróquia antes de aplicar.
3. **Um envio nunca muda dados.** `POST /atualizar/envio` (Turnstile, limite por IP, corpo pequeno, leitura estrita em `pacotes/dados/src/envio.ts`) guarda o envio na tabela `envios` como `pendente`. Com código, a paróquia vem sempre do código, nunca do corpo. Os locais referidos têm de ser locais publicados dessa paróquia.
4. **Aprovação no painel, com as gravações normais.** Na página da paróquia, o administrador vê cada parte do envio e aplica-a com os modais habituais, já preenchidos com o que a paróquia propôs (contactos, morada, horários, abertura, nova igreja ou capela). Tudo passa pelas guardas, pela validação e pelo histórico de sempre (`gravacao.ts`). No fim, marca o envio como tratado ou descarta-o (fica na auditoria).
5. **Horário de abertura das igrejas.** Novo campo opcional `abertura` nos locais: períodos (dias, abre e fecha), motivos (visitas, oração pessoal, adoração ao Santíssimo) e uma nota. `periodos` vazio quer dizer "só abre para as missas". O site mostra-o no horário de cada igreja.
6. **Acrescentar igrejas e capelas só pelo Arciprestado.** A gravação `novo-local` passa a ser só para administradores, com um formulário próprio no painel (é preciso o ponto no mapa).

## Consequências

- Migração `0002_atualizacao_guiada.sql` (tabelas `ligacoes` e `envios`). Como as outras, aplica-se à mão antes do deploy (`wrangler d1 migrations apply BD --remote`).
- Novo limite `LIMITE_ENVIOS` (3 envios por minuto por IP).
- Os envios guardam o nome e o telefone de quem preenche: dados pessoais no D1, só visíveis para os administradores, nunca no repositório. Não se guarda o IP.
- Revisão de segurança obrigatória para `worker/src/envios.ts` e `pacotes/dados/src/envio.ts` (texto do público guardado e mostrado no painel).
