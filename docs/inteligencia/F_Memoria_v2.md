# Fase F: memória estendida e avisos agrupados

**Chaves:** `YUI_MEMORIA_V2` = `off` (padrão) | `ativo`; `YUI_AVISOS_AGRUPAR` = `off` (padrão) | `ativo`; `YUI_AVISOS_RESUMO_MIN` = 120.
Com as chaves no padrão o comportamento não muda (só a migração aditiva roda).

## Código

| Arquivo | O quê |
|---|---|
| `src/core/memory/v2/migracao.js` | migração aditiva (doc 04 §2), idempotente, cópia antes, reversível |
| `src/core/memory/v2/politica.js` | regras puras: gravação (§3), credencial/sensível, precedência e conflito (§4) |
| `src/core/memory/v2/memoriaV2.js` | operações, pelo adaptador MemoryStore (B2.7) + colunas novas; painel; hipóteses |
| `src/core/continuidade.js` | `proporHipotese`: a hipótese usa o mesmo fluxo de proposta ("sim" sozinho, 2 min) |
| `src/core/avisos/agrupar.js` | resumo periódico das rotinas; exceções na hora; horário silencioso (`YUI_SILENCIO`) |
| `src/core/api/admin.js` + `server.js` | `GET /v1/admin/memoria-v2`, `GET .../conflitos`, `PUT/DELETE .../:id`, `POST .../conflitos/:id` |

## Migração

Na subida (`initMemory`), para `memory-personal` e `memory-discord`: se falta alguma coluna ou a tabela `memory_conflitos`,
faz checkpoint do WAL (motor nativo), copia o arquivo para `<banco>.pre-v2-<timestamp>.db` e só então aplica os `ALTER TABLE ADD COLUMN`.
Rodar de novo não faz nada. Falha na migração vai para o log e a memória segue como antes.

Tipos novos (doc 04 §1): `episode` e `procedure` gravam `type='note'` + `tipo_v2`, porque o `CHECK` antigo de `type` não os aceita e
trocar o `CHECK` exigiria recriar a tabela (não aditivo).

### Reverter

1. Parar a Yui; copiar `<banco>.pre-v2-<ts>.db` por cima de `<banco>.db` e apagar `<banco>.db-wal`/`-shm`. Perde o que foi gravado depois da cópia.
2. Ou, sem perder dados: `reverterMemoriaV2(getDbWrapper('<banco>'))` remove as colunas novas (`DROP COLUMN`) e a tabela `memory_conflitos`;
   o próximo `initMemory` as recria vazias (por isso, para manter revertido, rodar com uma versão sem a Fase F).

## Pendências

- Painel (React): telas da memória v2 e dos conflitos (a API está pronta).
- Quem chama `registrarInferencia`/`lembrarV2` na conversa (pré-rota do "lembra que" e as inferências) ainda não está ligado.
- Agrupamento no bot separado (o agrupador vive no cérebro / processo único).
