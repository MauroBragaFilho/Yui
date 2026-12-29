import { POLICY_STATES } from '../permissions.js';

/**
 * Matriz canônica Ação × Papel × Origem do motor de políticas (Fase 1).
 * Fonte: docs/arquitetura/ESPECIFICACAO_MOTOR_POLITICAS_FASE1.md §1.2. Linhas com `proposed: true` NÃO estão na
 * especificação: são a proposta para as ferramentas que já existem no Agent e dependem de aprovação do dono.
 *
 * Colunas (nesta ordem em cada linha):
 *   OWNER_LOCAL   dono no próprio PC (canal local autenticado)
 *   OWNER_REMOTE  dono por API remota (Tailscale/rede local)
 *   OWNER_DM      dono no Discord, em DM ou canal privado
 *   ADMIN_GUILD   quem tem ManageGuild num canal público do Discord
 *   MEMBER        demais papéis (TRUSTED, MEMBER, GUEST) e o dono em canal público sem ManageGuild
 *
 * Códigos: A = AUTO, S = ASK, C = CRITICAL, D = DENY.
 * `modifies`: ação que grava, apaga, executa ou bane. Com YUI_READ_ONLY=true vira DENY, sempre (exceto `escritaIsolada`, só `lab.*`: ver ESCRITA_ISOLADA).
 */

export const ORIGINS = Object.freeze({
  LOCAL_PC: 'LOCAL_PC',
  REMOTE: 'REMOTE',
  DISCORD_DM: 'DISCORD_DM',
  DISCORD_GUILD: 'DISCORD_GUILD',
});

export const COLUMNS = Object.freeze(['OWNER_LOCAL', 'OWNER_REMOTE', 'OWNER_DM', 'ADMIN_GUILD', 'MEMBER']);

const CODE = { A: POLICY_STATES.AUTO, S: POLICY_STATES.ASK, C: POLICY_STATES.CRITICAL, D: POLICY_STATES.DENY };

/** [ação, modifies, 'LRDAM em códigos', proposed?] */
const ROWS = [
  ['memory.read_own', false, 'AAAAA'],
  ['memory.forget_item', false, 'AAAAA'],
  // Apagar a PRÓPRIA memória hoje funciona também em somente leitura (é dado do usuário, não do computador): decisão a confirmar.
  ['memory.wipe_own', false, 'SSSSS'],
  ['memory.admin_inspect', false, 'AAADD'],
  // Apagar a memória de OUTRA pessoa (decisão da Liz, 18/11/2026): só o dono, COM a confirmação explícita do alvo
  // (core/memory/adminWipe.js; no Discord o botão do /yui-criador memorias; no painel a confirmação do app). Em enforce o dono
  // passa (ASK = segue com a confirmação); qualquer outro papel ou canal público é negado. Era 'CDDDD' (negado para todos fora
  // do PC). Continua `modifies`: com YUI_READ_ONLY=true a regra 1 (somente leitura vence sempre) segue negando.
  // // Ajuste de 29/11/2026 (Braga: "Sim, ajustar a matriz"; auditoria da imposição das classes 5-7): o modo somente leitura (YUI_READ_ONLY) fecha as FERRAMENTAS que mexem no computador, não a administração do dono nem a manutenção do próprio sistema. Sem `modifies`; as colunas de terceiros seguem D e gate() continua usando a mais restritiva entre legado e matriz.
  // Reverte a nota de 18/11 ('continua modifies'): apagar dados pessoais funciona sempre, como memory.wipe_own; a proteção real (só o dono + confirmação do alvo) está em adminWipe.js.
  ['memory.admin_wipe_user', false, 'SSSDD'],
  ['chat.generate_image', false, 'AAAAA'],
  ['chat.summarize', false, 'AAAAA'],
  ['radio.play_control', false, 'AAAAA'],
  ['radio.download_track', false, 'AAAAD'],
  ['admin.guild_configure', false, 'AAAAD'],
  ['admin.follow_social', false, 'AAASD'],
  ['admin.ban_user', true, 'AACDD'],
  ['dev.read_file_search', false, 'AAADD'],
  ['dev.write_apply_diff', true, 'CDDDD'],
  ['dev.run_terminal', true, 'CDDDD'],
  // Ferramentas do Agent que já existem (proposta):
  ['system.info', false, 'AAADD', true],
  ['files.search', false, 'AAADD', true],
  ['projects.open', false, 'AAADD', true],
  ['commands.list', false, 'AAADD', true],
  ['commands.run', true, 'CDDDD', true],
  ['apps.open', true, 'SSSDD', true],
  ['skills.use', false, 'AAADD', true],
  // Rotas da API (Fase 1, frente "API admin, BDS e memória"). Colunas OWNER_*: o painel é só do dono.
  ['memory.write_own', false, 'AAAAA', true],
  // // Ajuste de 29/11/2026 (Braga: "Sim, ajustar a matriz"; auditoria da imposição das classes 5-7): o modo somente leitura (YUI_READ_ONLY) fecha as FERRAMENTAS que mexem no computador, não a administração do dono nem a manutenção do próprio sistema. Sem `modifies`; as colunas de terceiros seguem D e gate() continua usando a mais restritiva entre legado e matriz.
  // Remoto C->S e DM D->S: reverte de propósito o 'remoto é crítico = negado'; a proteção remota fica no token do dono, na confirmação do painel e em YUI_PANEL_AI_EDIT. Em servidor público continua negado (use a DM).
  ['admin.ai_configure', false, 'SSSDD', true],     // chaves, provedores, baseUrl de IA e cofre
  ['admin.restart', false, 'SSDDD', true],         // reiniciar o processo não grava nem apaga no PC (ajuste de 29/11)
  ['admin.ia_rota_privada', true, 'SSDDD', true],  // pedir a nova verificação da rota privada de IA (uma sonda paga, sem conteúdo): só o dono; nunca desbloqueia direto
  ['admin.reminders_edit', false, 'AAADD', true],
  ['admin.discord_dm', false, 'AADDD', true],
  ['admin.gateway_reset', false, 'AADDD', true],
  ['media.download', false, 'AAAAA', true],   // baixar música/vídeo/torrent (temporários); hoje qualquer não banido
  ['admin.bot_config', false, 'SDSDD', true],    // painel global do bot (config.json): só o dono, no PC ou em DM
  // Lacunas do painel, entrega E (27/11/2026): aprovar ou recusar um plano (item 3 v2; a MESMA decidir() dos botões da DM) e entrar ou sair da live do YouTube
  // (item 4 v2; o MESMO comando da conversa). Só o dono, no PC ou pelo app; as regras são as do serviço. Sem `modifies` de propósito: os planos só leem, e "sair da
  // live" tem de funcionar sempre (inclusive em somente leitura), como na DM e no chat do app, que não passam por esta tabela.
  ['admin.plan_decide', false, 'AADDD', true],
  ['admin.live_control', false, 'AADDD', true],
  // Entrega E, parte 2 (item 9 v2): republicar o GTA mais recente num servidor (o canal configurado, a MESMA publicação do agendador, job.publish). Só o dono,
  // no PC ou pelo app. Sem `modifies`, como a publicação agendada: manda uma mensagem no Discord, não mexe no computador.
  ['admin.gta_republish', false, 'AADDD', true],
  // Entrega F, parte 2 (item 14): reautorizar o Google pelo painel (o início e o retorno). Só o dono, no PC ou pelo app (é para isso que existe: renovar sem o
  // script). ASK porque mexe com credencial: o painel confirma antes de começar, e a decisão fica na auditoria. Com `modifies`: grava o arquivo da autorização
  // no servidor; desde 29/11 sem `modifies` (a autorização do Google é conta do dono, não ferramenta), então o somente leitura não nega.
  ['admin.google_reauth', false, 'SSDDD', true],
  // Tarefas automáticas do processo (jobGuard.js): origem LOCAL_PC, papel dono. A manutenção (yt-dlp, binários, dados do GTA) é do próprio sistema: sem `modifies` desde 29/11, o somente leitura não a para.
  ['job.publish', false, 'ADDDD', true],
  ['job.notify', false, 'ADDDD', true],
  ['job.data_cleanup', false, 'ADDDD', true],
  ['job.cleanup_files', false, 'ADDDD', true],
  ['job.maintenance', false, 'ADDDD', true],
  // Planos com aprovação (YUI_PLANOS, só leitura): as leituras que ainda não tinham linha. Só o dono.
  ['plan.agenda_read', false, 'AAADD', true],
  ['plan.tasks_read', false, 'AAADD', true],
  ['plan.web_search', false, 'AAADD', true],
  ['plan.reminders_read', false, 'AAADD', true],
  ['plan.lists_read', false, 'AAADD', true],
  ['bds.read', false, 'AAADD', true],
  ['painel.resumo', false, 'AAADD', true], // painel v2, etapa 4: o resumo leve da Central (GET /v1/painel/resumo); só o dono, só leitura, sem IA
  ['bds.write', true, 'SSDDD', true],
  ['bds.delete', true, 'SSDDD', true],
  ['bds.purge', true, 'SCDDD', true],              // apagar de vez: no PC pede confirmação; remoto (app) é crítico = negado
  // Live dos amigos, etapa 1 (vínculos; docs/fases/PLANO_TECNICO_LIVE_AMIGOS_ETAPA1.md §5, aprovado pela Liz em 27/11/2026). A CAMADA OBRIGATÓRIA
  // (src/core/liveAmigos/camada.js) roda antes, no serviço, e este motor só pode apertar. Revogar e "apagar meus dados" sem `modifies` de propósito, como
  // memory.wipe_own: a exclusão de dados de pessoas tem de funcionar sempre (inclusive em somente leitura). AUTORIZAR cria um vínculo novo e persistente:
  // com `modifies` (parecer da Liz de 28/11/2026), então o modo somente leitura (YUI_READ_ONLY=true, em enforce) nega.
  ['live_amigos.listar', false, 'AAADD', true],
  ['live_amigos.autorizar', true, 'SSSDD', true],
  ['live_amigos.revogar', false, 'SSSDD', true],
  ['live_amigos.apagar_meus_dados', false, 'SSSSS', true],
  // Etapa 2 (consentimento e perfil do amigo; docs/fases/LIVE_AMIGOS_ETAPA2_RELATORIO.md). Dar o aceite e mudar o perfil gravam estado: com `modifies`
  // (o modo somente leitura nega) e com confirmação por botão. TIRAR o consentimento é remoção de dados: sem `modifies`, como revogar e apagar, para funcionar sempre.
  // Ver o próprio perfil só lê. A camada obrigatória confere que é o PRÓPRIO vínculo; o motor só aperta.
  ['live_amigos.consentir', true, 'SSSSS', true],
  ['live_amigos.retirar_consentimento', false, 'SSSSS', true],
  ['live_amigos.ver_perfil', false, 'AAAAA', true],
  ['live_amigos.mudar_perfil', true, 'SSSSS', true],
  // B2.5 (28/11/2026): as lacunas do inventário da B2.2 (ferramentas do registro sem linha na matriz). Todas "proposed" e com a decisão que
  // reproduz o comportamento de hoje (ninguém fica mais restrito do que já é, salvo onde anotado). Só passam a valer com YUI_POLICY_MODE=enforce
  // ou com a classe delas em YUI_POLICY_ENFORCE_CLASSES (padrão vazio).
  ['chat.read', false, 'AAAAA', true],             // consultas de leitura da conversa (jogos, cotação, pesquisa, GTA, menu, interpretador)
  ['chat.tool_dispatch', false, 'AAAAA', true],    // interceptador ACTION_TOOLS: a ferramenta escolhida passa de novo pelo guarda dela
  ['voice.call', false, 'AAAAA', true],            // entrar/sair da call, falar (TTS) e ouvir (STT) na call
  ['reminders.own', false, 'AAAAA', true],         // os próprios lembretes (listar e criar)
  ['lists.own', false, 'AAAAA', true],             // as próprias listas (pré-rota de listas)
  // Moderação automática pela IA (ia_automod / moderacao.automod). Hoje o padrão é YUI_AUTOMOD_AI_BAN=review: a IA PROPÕE e o dono decide pelo
  // botão. A matriz exige confirmação (ASK) de dono e admin e nega membro comum; o modo "auto" continua sendo uma escolha explícita do dono no
  // painel (não mudamos o padrão: ele já é "review").
  ['moderation.ai_automod', true, 'SSSSD', true],
  ['live.chat_send', false, 'AAADD', true],        // a Yui falar no chat da live do YouTube (classe 4): só por pedido do dono
  ['agent.chat', false, 'AADDD', true],            // chat do Agent pela API (as ferramentas dele têm linhas próprias)
  ['mcp.bridge', true, 'CDDDD', true],             // ponte MCP (classe 6): só no PC, com aprovação crítica
  // Revisão da Liz (28/11/2026): direitos do titular. Ver o que está guardado e ler como os dados são tratados só LEEM (funcionam sempre, inclusive em somente leitura).
  // O PORTÃO do processamento (live_amigos.processar) é só da camada obrigatória, sem passar pelo motor: o motor gravaria uma linha de auditoria por mensagem do chat.
  ['live_amigos.acessar_dados', false, 'AAAAA', true],
  ['live_amigos.informar', false, 'AAAAA', true],
  ['google.write', false, 'SSSDD', true],          // Fase 4: escrever na Agenda e nas Tarefas do Google (classe 4, ação externa como live.chat_send): só o dono, sempre com confirmação
  ['whatsapp.send', false, 'SSSDD', true],          // mandar mensagem no WhatsApp do dono (classe 4, ação externa): só o dono, sempre com confirmação
  // Yui Desktop (prova de conceito): ferramentas do PI-Desktop pedidas pela API (coluna OWNER_REMOTE); o autorizador ainda nega caminho fora dos projetos, segredo e bash fora da inspeção.
  ['desktop.read', false, 'AADDD', true],
  // 29/11/2026 (Braga, autonomia por TAREFA, aprovação só por EXCEÇÃO). A causa dos "sim" repetidos era a CLASSIFICAÇÃO: write/edit/mcp/subagente = 'SSDDD' (ASK sempre) e bash 'CDDDD'.
  // Agora o autorizador classifica cada chamada: rotina DENTRO do projeto aberto na sessão (cwd) = AUTO ('A'); fora do projeto e destrutivo relevante = ASK ('S', "sim CÓDIGO" do dono na DM,
  // aprovação vinculada à chamada, uso único); MCP segue a confiança do servidor que o app manda (autônomo AUTO; perguntar: leitura AUTO e o resto ASK; desconhecido DENY). Protegidos (segredos, guarda, dados do app, sistema, pasta da Yui) são DENY no autorizador, antes da matriz. Nenhuma tem
  // `modifies`: o somente leitura da Yui protege o servidor dela, não o computador do dono.
  ['desktop.projeto_escrita', false, 'AADDD', true],
  ['desktop.projeto_comando', false, 'AADDD', true],
  ['desktop.projeto_subagente', false, 'AADDD', true],
  ['desktop.fora_leitura', false, 'SSDDD', true],
  ['desktop.navegador_ler', false, 'AADDD', true],          // navegador do app (30/11/2026): navegar e ler página pública = AUTO; endereço local/Gmail e evaluate/cdp = DENY no autorizador
  ['desktop.navegador_agir', false, 'SSDDD', true],         // clicar e preencher na página aberta = ASK ("sim CÓDIGO" do dono)
  ['desktop.envio_externo', false, 'SSDDD', true],           // cautela depois de ler a web (30/11/2026): enviar dados para fora logo depois de conteúdo de página = ASK; sem a leitura da web a regra é a de antes
  ['desktop.fora_escrita', false, 'SSDDD', true],
  ['desktop.fora_comando', false, 'SSDDD', true],
  ['desktop.destrutivo', false, 'SSDDD', true],
  ['desktop.mcp.autonomo', false, 'AADDD', true],           // MCP (liberado 29/11/2026): o app manda a confiança do servidor em cada chamada
  ['desktop.mcp.perguntar_leitura', false, 'AADDD', true],
  ['desktop.mcp.perguntar', false, 'SSDDD', true],
  ['desktop.mcp.desconhecido', false, 'DDDDD', true],
  // Yui Desktop v1, aparelho e token (contrato DESKTOP_API_V1.md, seção 1; parecer da Liz de 29/11/2026). NENHUMA tem `modifies`: o somente leitura da Yui protege o
  // servidor dela, e estas ações são o dono usando (ou desligando) o PRÓPRIO desktop; travar o pareamento, a renovação ou a revogação em somente leitura deixaria o
  // dono sem como entrar ou, pior, sem como expulsar um aparelho. Pedir o pareamento e renovar não têm papel (quem chama ainda não tem token; valem pelo código aprovado
  // na DM e pelo token de renovação), por isso 'A' em todas as colunas; o efeito só acontece depois do "sim CÓDIGO" do dono. Sair e listar/revogar são do dono.
  ['desktop.parear', false, 'AAAAA', true],
  ['desktop.renovar', false, 'AAAAA', true],
  ['desktop.sair', false, 'AADDD', true],
  ['desktop.aparelhos_listar', false, 'AAADD', true],
  ['desktop.aparelhos_revogar', false, 'AAADD', true],
  // Yui Desktop, S2 (29/11/2026): as rotas de CHAT e de TELAS de /v1/desktop/* (src/core/desktop/rotas.js), sempre do dono pelo aparelho (coluna OWNER_REMOTE; o app
  // no mesmo PC da Yui cai em OWNER_LOCAL). As classes são as das equivalentes do painel e da DM: o chat é o do agent.chat; ler o resumo, as aprovações, os lembretes e a
  // memória são leituras do dono (como plan.*_read); criar, apagar e adiar lembretes é o admin.reminders_edit; APAGAR um item da memória é o memory.forget_item; RECUSAR é o
  // admin.plan_decide. Nenhuma tem `modifies` (como as do painel): o modo somente leitura fecha as FERRAMENTAS do computador, não o dono mexendo nos próprios dados.
  // NÃO há linha para APROVAR: aprovar ação ou plano é só pela DM, de propósito (o agente com o controle do computador não aprova a si mesmo).
  ['desktop.chat', false, 'AADDD', true],
  ['desktop.resumo', false, 'AAADD', true],
  // modos de trabalho (Frente 3): pedir um modo (rotas /v1/desktop/modos* e a ferramenta yui_modo_trabalho). Só o dono em contexto privado: o Desktop pareado (OWNER_REMOTE ou OWNER_LOCAL)
  // ou a DM dele. Servidor (administrador ou membro) e qualquer contexto desconhecido = NEGADO. `modifies`: o somente leitura nega, porque a ordem manda o PC mudar de estado.
  ['desktop.modos', true, 'AAADD', true],
  // a tela do WhatsApp (conectar, desconectar e apagar o que está guardado): o dono mexendo no que é dele, só pelo aparelho
  ['desktop.whatsapp', false, 'AADDD', true],
  // ouvir e assistir junto (30/11/2026): o comentário solto da Yui sobre a música ou o vídeo do momento; a mesma classe do chat (gasta IA, só o dono pelo aparelho)
  ['desktop.midia.comentario', false, 'AADDD', true],
  ['desktop.aprovacoes.listar', false, 'AAADD', true],
  ['desktop.aprovacoes.recusar', false, 'AADDD', true],
  ['desktop.lembretes.listar', false, 'AAADD', true],
  ['desktop.lembretes.criar', false, 'AAADD', true],
  ['desktop.lembretes.apagar', false, 'AAADD', true],
  ['desktop.lembretes.adiar', false, 'AAADD', true],
  ['desktop.memoria.listar', false, 'AAADD', true],
  ['desktop.memoria.apagar', false, 'AADDD', true],
  // as conversas por conversa (listar e abrir = leituras do dono; apagar = o dono apagando o que é dele, como a memória)
  ['desktop.conversas.listar', false, 'AAADD', true],
  ['desktop.conversas.apagar', false, 'AADDD', true],
  ['desktop.estado', false, 'AAADD', true], // o estado ao vivo do cérebro (enum fechado + rótulo fixo, nunca conteúdo): leitura do dono, como o resumo
  ['desktop.conversas.alterar', false, 'AADDD', true], // renomear, fixar, arquivar e marcar projeto: o dono organizando o que é dele (mesma classe de apagar)
  // Laboratório da Yui (30/11/2026; docs/fases/PLANO_LABORATORIO_YUI_2026-11-30.md): as yui_lab_* (ferramentas do servidor sobre a CÓPIA dos projetos, só o dono) e as rotas das propostas.
  // Ler, listar e buscar só leem; editar e propor gravam, mas SÓ na cópia (AUTO para o dono, com auditoria). Nenhuma toca o projeto real.
  ['lab.leitura', false, 'AAADD', true],
  // Decisão do Braga (01/12/2026, "Liberar só o laboratório"): o servidor roda com YUI_READ_ONLY=true, e isso bloqueava o L1 inteiro (a Yui só analisava). Editar
  // e propor mexem SÓ nas cópias em C:\YuiLab\projetos, pelo YuiLab Worker (conta sem privilégio, sem rede, isolamento testado 16/16); nunca no PC do dono nem na
  // produção. Condição da Liz (01/12/2026): continuam `modifies` (são escrita, não "leitura"), e a exceção é a marca `escritaIsolada` (ESCRITA_ISOLADA, abaixo), que o motor
  // de política reconhece para NÃO aplicar o somente leitura. A marca só vale para ações `lab.*`: o módulo não carrega com outra. O somente leitura segue fechando tudo que mexe no computador.
  ['lab.editar', true, 'AAADD', true],
  ['lab.proposta', true, 'AAADD', true],
  ['desktop.lab.propostas.listar', false, 'AAADD', true], // GET /v1/desktop/lab/propostas e /<id> (com o diff): leituras do dono pelo aparelho
  ['desktop.lab.propostas.aplicada', false, 'AAADD', true], // o dono avisando que aplicou a proposta (ramo e data); só marca o estado, não toca o projeto
  ['desktop.lab.github.ler', false, 'AAADD', true], // GET /v1/desktop/lab/github: só { configurado, repositorios, mapa }; o token nunca volta
  ['desktop.lab.github.alterar', false, 'AADDD', true], // PUT e DELETE: o dono guardando ou apagando o token de leitura e a lista de repositórios; só pelo aparelho (nunca pela DM)
  // cópia na hora (PR A de 14/12/2026): só o dono pelo aparelho (nunca pela DM). Gravam SÓ no laboratório isolado (a pasta C:\YuiLab\projetos, pelo worker sem privilégio), nunca no PC nem na produção
  ['desktop.lab.copias.listar', false, 'AAADD', true], // GET /v1/desktop/lab/copias: nome, modo, contagens e datas; nenhum caminho de arquivo
  ['desktop.lab.copias.enviar', false, 'AADDD', true], // POST .../abrir, parte e fechar: o Desktop levando a cópia filtrada (só com YUI_LAB_COPIA_NA_HORA=true)
  ['desktop.lab.copias.remover', false, 'AADDD', true], // DELETE .../<projeto>: tirar a cópia do laboratório (nunca com proposta aberta)
  ['desktop.lab.propostas.descartar', false, 'AAADD', true], // o dono descartando uma proposta (dado dele); sem `modifies`, como apagar uma conversa
];

/**
 * ESCRITA ISOLADA: ações que gravam, mas SÓ nas cópias isoladas do laboratório (C:\YuiLab\projetos, pelo YuiLab Worker, numa conta sem privilégio), nunca no computador do dono.
 * O somente leitura (YUI_READ_ONLY) não as nega (policyEngine.evaluate). Não é "não modifica": continuam `modifies`, e a marca NÃO autoriza escrita em geral.
 * Só vale para ações `lab.*`; uma marca em outra ação faz o módulo falhar ao carregar.
 */
export const ESCRITA_ISOLADA = Object.freeze(new Set(['lab.editar', 'lab.proposta']));
for (const a of ESCRITA_ISOLADA) {
  if (!String(a).startsWith('lab.')) throw new Error(`escritaIsolada só vale para ações lab.*: "${a}"`);
}

export const MATRIX = Object.freeze(new Map(ROWS.map(([action, modifies, codes, proposed = false]) => {
  const decisions = Object.fromEntries(COLUMNS.map((col, i) => [col, CODE[codes[i]]]));
  const escritaIsolada = ESCRITA_ISOLADA.has(action);
  if (escritaIsolada && !modifies) throw new Error(`escritaIsolada só faz sentido em ação que modifica: "${action}"`);
  return [action, Object.freeze({ action, category: action.split('.')[0].toUpperCase(), modifies, escritaIsolada, decisions: Object.freeze(decisions), proposed })];
})));
for (const a of ESCRITA_ISOLADA) if (!MATRIX.has(a)) throw new Error(`escritaIsolada em ação que não está na matriz: "${a}"`);

/** Ferramentas e ações antigas -> ação canônica (as que não aparecem aqui não são avaliadas ainda). */
export const ACTION_ALIASES = Object.freeze({
  // Agent do chat
  'system.info': 'system.info',
  'files.search': 'files.search',
  'projects.open': 'projects.open',
  'apps.open': 'apps.open',
  'commands.list': 'commands.list',
  'commands.run': 'commands.run',
  // Lacunas do painel, item 11: a imagem no chat do app é a MESMA ação do generate_image do Discord (POLICY_CHAT_AUTONOMY aperta as duas).
  'imagem.gerar': 'chat.generate_image',
  // Ações de código (o vocabulário de src/core/dev/actions.js). A aba Código e o agente dela saíram em 27/11/2026; as linhas dev.* e estes apelidos
  // ficam porque são a especificação da Fase 1 (§1.2) e a política que as tarefas do Yui Dev (src/core/dev/tarefas.js, Fase 4, desligadas) vão usar.
  'dev:list_dir': 'dev.read_file_search',
  'dev:read_file': 'dev.read_file_search',
  'dev:search_code': 'dev.read_file_search',
  'dev:web_search': 'dev.read_file_search',
  'dev:write_file': 'dev.write_apply_diff',
  'dev:apply_diff': 'dev.write_apply_diff',
  'dev:run_terminal': 'dev.run_terminal',
  // B2.5: ids do registro (B2.2) que não tinham linha -> ação canônica.
  search_game: 'chat.read', search_web: 'chat.read', generate_reply: 'chat.read', show_bot_menu: 'chat.read', get_help: 'chat.read',
  check_steam: 'chat.read', convert_currency: 'chat.read', check_game_info: 'chat.read', check_pc_compatibility: 'chat.read', gta_online: 'chat.read',
  'prerota.planos': 'chat.read', 'prerota.modrinth': 'chat.read', 'prerota.biblioteca': 'chat.read', 'prerota.gta': 'chat.read',
  'prerota.resumo_chat': 'chat.read', 'prerota.pesquisa': 'chat.read', 'slash.consultas': 'chat.read', 'slash.conversa': 'chat.read',
  'interpretador.leitura': 'chat.read',
  'prerota.acao_falsa': 'chat.tool_dispatch',
  join_voice_call: 'voice.call', leave_voice_call: 'voice.call', radio_leave_call: 'voice.call', radio_voice_stt: 'voice.call', voice_tts: 'voice.call',
  'slash.voz': 'voice.call', 'voz.fala': 'voice.call',
  radio_play_music: 'radio.play_control', radio_pause_resume: 'radio.play_control', radio_stop_music: 'radio.play_control', radio_next_track: 'radio.play_control',
  radio_prev_track: 'radio.play_control', radio_skip_to: 'radio.play_control', radio_remove_track: 'radio.play_control', radio_toggle_shuffle: 'radio.play_control',
  radio_set_repeat: 'radio.play_control', radio_show_queue: 'radio.play_control', radio_unknown_command: 'radio.play_control', get_current_music: 'radio.play_control',
  listar_lembretes: 'reminders.own', criar_lembrete: 'reminders.own', 'prerota.lembretes': 'reminders.own',
  'prerota.listas': 'lists.own',
  'prerota.memoria_conversa': 'memory.wipe_own', 'slash.memoria_propria': 'memory.wipe_own', 'prerota.continuidade': 'memory.write_own',
  'slash.aceitar_tos': 'admin.guild_configure',
  ia_automod: 'moderation.ai_automod', 'moderacao.automod': 'moderation.ai_automod',
  'live.falar_chat': 'live.chat_send',
  'bds.buscar': 'bds.read', 'bds.listar': 'bds.read', 'bds.recentes': 'bds.read', 'bds.status': 'bds.read',
  'google.leitura': 'plan.agenda_read',
  'api.chat_agent': 'agent.chat', 'mcp.ponte': 'mcp.bridge',
  'job.planos_tick': 'job.notify', 'job.sem_nome_em_jobs': 'job.data_cleanup',
});

export function canonicalAction(name) {
  const key = String(name ?? '');
  if (MATRIX.has(key)) return key;
  return Object.hasOwn(ACTION_ALIASES, key) ? ACTION_ALIASES[key] : null;
}

/** Ordem de rigor: AUTO < ASK < CRITICAL < DENY. */
export const STRICTNESS = Object.freeze({ [POLICY_STATES.AUTO]: 0, [POLICY_STATES.ASK]: 1, [POLICY_STATES.CRITICAL]: 2, [POLICY_STATES.DENY]: 3 });
export const stricter = (a, b) => (STRICTNESS[a] >= STRICTNESS[b] ? a : b);
