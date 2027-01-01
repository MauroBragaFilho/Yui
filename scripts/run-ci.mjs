// Executa as suítes OFFLINE da Yui (sem Discord, sem chaves, sem rede) e resume o resultado.
//   npm run test:ci            roda tudo
//   npm run test:ci -- core    roda só as que contêm "core" no nome
//   node scripts/run-ci.mjs --parte=1/3   roda só a 1ª de 3 partes de duração parecida (scripts/ci-partes.mjs; é o que o GitHub Actions faz, uma parte por máquina)
//
// Cada suíte é um script do package.json ("test:...") que começa com `node`. Falha = código de saída
// diferente de zero. Exceção documentada: no Node 24 para Windows, algumas suítes terminam com um aborto
// do libuv DEPOIS de imprimir "N testes OK" (defeito ao sair com handles abertos, anterior ao CI);
// isso só é aceito se a saída mostrar o resumo de sucesso e nenhum erro de asserção.
//
// BLOQUEIO DE INTEGRAÇÃO EXTERNA (etapa 8, rodada depois da revisão da Liz, §12): nenhum teste normal acessa um serviço externo em silêncio. Cada suíte roda do
// jeito que tests/helpers/coberturaBloqueio.mjs a classifica: `proprio` (o teste cria o bloqueio dos processos que abre), `envolvida` (o teste roda num processo
// só: AQUI o processo dele sobe com o bloqueio carregado e o registro é conferido no fim; qualquer tentativa de rede, DNS, UDP, programa ou worker que não esteja
// declarada em tests/externos.json derruba a suíte) ou `declarada` (fora do bloqueio, com o motivo no registro). Os testes que acessam serviços de verdade NÃO estão
// aqui: ficam em tests/externos.json e só rodam com YUI_TESTES_EXTERNOS=true (npm run test:externos). O test:cobertura-bloqueio confere tudo isso.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { classificarSuite, liberarDe, lerRegistro } from '../tests/helpers/coberturaBloqueio.mjs';
import { criarBloqueio } from '../tests/helpers/bloqueioExternoTeste.js';
import { dividir, lerParte } from './ci-partes.mjs';

const root = path.resolve(import.meta.dirname, '..');
const scripts = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).scripts;

/** Suítes que rodam sem rede, sem Discord e sem Windows específico. Acrescente aqui ao criar uma nova. */
export const SUITES = [
  'test:core', 'test:core-api', 'test:core-agent', 'test:readonly', 'test:permgaps', 'test:panel', 'test:alerts', 'test:avisos', 'test:avisosfila', 'test:avisos-agrupar', 'test:memoria-v2', 'test:aprendizado', 'test:planos',
  'test:persona', 'test:mentions', 'test:search', 'test:gateway', 'test:ordemias', 'test:geminipago', 'test:gatewayunicobot', 'test:config', 'test:memperm', 'test:memret', 'test:memorystore', 'test:audiencia', 'test:vozaudaux', 'test:vozaudcerebro', 'test:vozaudbot', 'test:histcomp', 'test:fase2', 'test:gatewaychecagem', 'test:hybrid',
  'test:audit', 'test:backup', 'test:backupusuario', 'test:backupcofre', 'test:envparacofre', 'test:historico', 'test:wavc2pa', 'test:dmowner', 'test:chatintents', 'test:imageintent', 'test:library', 'test:letras',
  // Lacunas do painel, entrega F, item 11: a imagem no Chat do app (YUI_APP_IMAGEM, desligada): política, pré-rota dos dois lados, link curto, filtro, limite,
  // auditoria sem o pedido e a entrega bot -> cérebro pelo canal de verdade (gerador falso, sem rede).
  'test:imagemapp',
  // Artes melhores (YUI_ARTES, desligada): a fila dos geradores sem a Stability e com os dois identificados (token só para os Spaces oficiais), o formato pelo
  // tipo de arte, o "refaz" e o "ajusta" e o pedido em frases. Cliente do Gradio e download falsos: sem rede.
  'test:artes',
  'test:reminders', 'test:remindersapi', 'test:lembretesdono', 'test:fusodono','test:llmsafety', 'test:context', 'test:safefetch', 'test:netdefaults',
  'test:healthreport', 'test:guilddelete', 'test:redditguard', 'test:chromeprofile', 'test:interactionstats',
  'test:dev', 'test:security', 'test:approvals', 'test:routes', 'test:discordguard', 'test:jobguard', 'test:binverify', 'test:aibaseurl', 'test:lockverify',
  'test:importgraph', 'test:dbnative', 'test:backupwal', 'test:contextnative',
  'test:coreresearch', 'test:ownerlock', 'test:channel',
  // Etapa 14 (item 4a): skills no padrão aberto (agentskills.io), DESLIGADAS por padrão (YUI_SKILLS). O carregador, a validação da especificação, a escolha determinística e a prova de que nada
  // de uma skill é executado (num processo só, pasta temporária); e a conversa do cérebro com a IA falsa: só o dono, só dirigida à Yui, sem ferramentas, chave desligada = nada muda.
  'test:skillspadrao', 'test:skillscerebro',
  // Etapa 3: cérebro e bot em processos de verdade (cópia do código e bancos em pasta temporária, IA falsa, token falso).
  'test:separacao',
  // Etapa 4: operação dos dois processos (supervisor de verdade, quedas, idempotência persistente, backup com o cérebro
  // rodando; IA falsa e Discord falso, só em NODE_ENV=test). ~50 s.
  'test:operacao',
  // Etapa 4: memory.admin_wipe_user igual nos dois modos (o mesmo roteiro do /yui-criador memorias, local e pelo canal).
  'test:memoriaadmin',
  // Live dos amigos, etapa 1 (vínculos): processo único e cérebro + bot pelo canal de verdade.
  'test:liveamigos', 'test:liveamigoscanal',
  // Live dos amigos, etapa 2 (perfil e consentimento).
  'test:liveamigosetapa2',
  // Live dos amigos, etapa 3, E3.0: a medição do fluxo (só números), do "como está" do dono e do avisador.
  'test:livemedicao',
  // Live dos amigos, etapa 3, E3.1: o orçamento de cota (tetos, reserva atômica, persistência só com números, dono e avisador relatando, exclusão do vínculo).
  'test:liveorcamento',
  // Live dos amigos, etapa 3, E3.2: a descoberta da live do amigo pelo avisador (canais internos só em memória, evento mínimo, livesNoAr, conferência na hora).
  'test:livedescoberta',
  // Live dos amigos, etapa 3, passo E3.3 (IA SÓ pela Groq): perfil live_amigos sem fallback, persona que não nega ser IA (e as outras iguais), filtros de entrada e saída, privacidade do que vai à Groq e a injeção da seção 6.4; Groq falsa.
  'test:liveamigosia',
  // Entrada automática por moderação (30/11), passos 2 e 3: o registro de canais autorizados (frases do dono, painel, app), a exclusão que tira do orçamento e do avisador, e a descoberta pelo registro.
  'test:livecanais',
  // Entrada automática por moderação (30/11), passo 4: a verificação de moderação (marca da própria conta, prazo, reconexão, perda, 403, 4 h, cota; nada à Groq nem ao chat, nada do chat guardado).
  'test:liveverificacao',
  // Entrada automática na live do PRÓPRIO dono (01/12): YUI_LIVE_DONO_AUTO (desligada, ligada, já numa live, tirada por "sai da live" e depois de reiniciar, aviso por DM, cota, auditoria) e o encaminhamento do avisador
  'test:livedonoauto',
  // Entrada automática por moderação SEM o vínculo (YUI_LIVE_AMIGOS ausente) e o passo de responder (E3.5): apresentação, Groq, filtros, orçamento, perda da marca, 403, reconexão, observar/off e registrar pelo nome do monitor
  'test:liveentradaresponder',
  // Yui Desktop (prova de conceito): POST /v1/desktop/autorizar (o PI propõe, a Yui decide): projetos permitidos, segredos, pasta da Yui, bash de inspeção, só o dono, off = 404, falha = deny.
  'test:desktopautorizar',
  // Yui Desktop v1 (S1): aparelho e token (pareamento por DM com código, token de dispositivo de 15 min, renovação que gira e reuso que revoga, escopo só em /v1/desktop/*, aparelhos pela API e pela DM).
  'test:desktopaparelhos',
  // Yui Desktop, S2: chat pela Yui (OpenAI, com e sem stream, ferramentas desligadas no servidor, fio desktop:owner) e telas (resumo, aprovações só listar/recusar, lembretes, memória), off = 404, políticas.
  'test:desktoprotas',
  'test:desktopagente',
  // Yui Desktop, modo agente: as ferramentas da PRÓPRIA Yui no servidor (yui_*) junto das do app: lista, laço, continuação, política (allow/confirm/deny), aprovação pela DM, auditoria sem conteúdo.
  'test:desktopservidor',
  // Yui Desktop: a Yui guarda lembranças pelo chat (yui_memoria_salvar, YUI_DESKTOP_MEMORIA_SALVAR, desligada): peso pelo pedido direto, filtros, teto, Programadora sem ela e a continuidade no Desktop.
  'test:desktopmemoria',
  'test:desktoplocal',
  // Modos de Trabalho (Frente 3, servidor): validador de presets, declarar, ordens de 2 min entregues uma vez, DM (0, 1 e 2 PCs), confirmação, auditoria sem caminho.
  'test:modostrabalho',
  // Ações para o celular (S8): "toca X" e "quanto tempo até X" por código, URLs de lista fechada, TomTom falsa, cota, cache, rota do chat só no Android.
  'test:celularapps',
  'test:celularferramentas',
  // Acesso fora do Tailscale pelo Funnel (porta pública, desligada por padrão): chave do app por hash, freio por IP, só /v1/desktop/, via publico, chave pela DM do dono.
  'test:acessopublico',
  // Condições da Liz (30/11) para o acesso público: janela do pareamento, avisos ao dono, sobrecarga, IP sem falsificação, matriz de isolamento, chave que não reaparece e revogação dos aparelhos pareados pelo público.
  'test:acessopublico-isolamento',
  'test:rededecasa',
  // Yui Desktop: origem "programa" (outros programas usando a Yui como modelo, com persona, sem tocar o fio do app) e cumprimento só no começo da conversa.
  'test:desktopprograma',
  // Yui Desktop e app do celular (30/11): as conversas por conversa no servidor (X-Yui-Conversa, texto inteiro, trilha de ferramentas), a compactação automática a 80% e a manual, o corte de reserva, as rotas /v1/desktop/conversas, o pareamento do celular.
  'test:desktopconversas',
  // Yui Desktop, fase D0 (30/11): a porta do app para o painel (/v1/desktop/painel/*): lista fechada, mesmo despacho e política da rota original, confirmação pela DM, BDS em fluxo, limite de taxa próprio e auditoria sem ids.
  'test:desktoppainel',
  // Yui Desktop (30/11): segredos ocultos antes de ir para a IA (resultados de ferramenta do app e das yui_*, conversa guardada), sem falso positivo em hash, UUID e lockfile.
  'test:desktopsegredos',
  // Yui Desktop (30/11): o resumo do dia do que o agente fez no computador (DM às 21:00, YUI_DESKTOP_RESUMO_HORA; dia vazio não manda; "o que você fez hoje no Desktop" por conversa).
  'test:desktopresumo',
  // Yui Desktop (30/11): ouvir e assistir junto (X-Yui-Ouvindo no contexto do chat, POST /v1/desktop/midia/comentario com limite no servidor e liga/desliga por conversa).
  'test:desktopmidia',
  // Visão e áudio (03/12): imagem no chat do app (data URL, cache na continuação do agente, origem programa e subagente ignoram), POST /v1/desktop/audio/transcricao (limites, 422, 429, 503, auditoria sem texto, fora do Funnel), o módulo de áudio recebido e o sttService com o formato real, e o áudio na DM do Discord (mensagem de voz, arquivo de áudio, falha). Tudo com dublês, nenhum provedor real.
  'test:desktopvisaoaudio',
  'test:desktopfala',
  // WhatsApp do dono, etapa 1 (YUI_WHATSAPP, desligado): o pedido e os textos (puro), o envio com o "sim" (dublê, nada conecta) e as portas (DM, Desktop, celular, histórico).
  'test:whatsapppedido',
  'test:whatsappenvio',
  'test:whatsappportas',
  // WhatsApp, etapa 2 (tudo desligado): a guarda cifrada, o programa separado (zap) e as pontes com o supervisor, o canal e o cérebro.
  'test:whatsappguarda',
  'test:whatsappzap',
  'test:whatsapppontes',
  // WhatsApp, etapa 3 (tudo desligado): a sessão cifrada, a tradução dos eventos, a conexão só leitura e a página do QR. Biblioteca real de zap-lib (npm ci lá antes), nada conecta.
  'test:whatsappsessao',
  'test:whatsapptraducao',
  'test:whatsappconexao',
  'test:whatsappqr',
  // WhatsApp, etapa 4 (tudo desligado): ler e resumir (adaptador e IA falsos) e as rotas da tela do Desktop. Nada conecta, sem rede.
  'test:whatsappleitura',
  'test:whatsappaudio',
  'test:whatsapptela',
  // Autoconhecimento (YUI_AUTOCONHECIMENTO, desligado): a pergunta sobre ela, a leitura do próprio código, a ficha conferida contra as funções de verdade e as portas. Sem rede e sem IA.
  'test:autoconhecimento',
  'test:desktopestadovivo',
  'test:audiorecebido',
  // Áudio recebido, 05/12: o serviço do núcleo transcreverAudio(bytes, nomeDoArquivo), só a Groq (whisper-large-v3-turbo), com a Groq falsa: formatos, chaves, falhas, nada em disco, log sem texto.
  'test:transcreveraudio',
  'test:discordaudio',
  // Ler PDF, Word, planilha e apresentação mandados na conversa (YUI_LER_PDF e YUI_LER_OFFICE, desligadas): de onde vem o arquivo, as perguntas seguintes, os motivos de falha e a chave paga, com o download e o Gemini falsos. Sem rede.
  'test:lerpdf',
  // Documentos do Office (YUI_LER_OFFICE, padrão desligada): a extração (numeração, formatos, arquivo hostil) e o processo da leitura, com prazo e teto de memória. Sem rede.
  'test:office',
  // Fora do ar (YUI_FORA_DO_AR, desligada): o computador que dormiu, a queda, a tarefa do dia refeita, o aviso único ao dono e a pergunta na conversa, com relógio falso. Sem rede.
  'test:foradoar',
  // Laboratório da Yui, L0 (30/11): a cópia filtrada dos projetos (exclusões por regra e por segredo, git novo sem o histórico, manifesto sem caminho do PC; o envio só tem os comandos montados, nunca executados).
  'test:laboratoriocopia',
  // Laboratório da Yui (parecer da Liz): a cópia não segue junção nem link para fora do projeto (raiz, subpasta, encadeada, link de arquivo, caminho com .. ou absoluto).
  'test:laboratoriocopialinks',
  // Laboratório da Yui (parecer da Liz, 01/12): a decisão de excluir por segredo (formatos conhecidos em qualquer arquivo, `configuracao` só em configuração, `credencial-generica` em código e documentação) e a revarredura da cópia.
  'test:laboratoriocopiasegredos',
  // Laboratório da Yui, L1 (30/11): as ferramentas yui_lab_* sobre a cópia dos projetos (caminho estrito com junção, nome sensível, segredo oculto, editar só na cópia, proposta com diff e volta à base), as rotas das propostas (aparelho, dono, fora do Funnel) e a pré-rota da DM.
  'test:laboratorio',
  // Laboratório da Yui, parecer da Liz (30/11): projetos fictícios maliciosos (segredos, junções, traversal, credenciais de ferramenta, backup, dump, README com instrução): nada sai, nada alcança a pasta da Yui viva, diffs só da cópia, proposta com hash e origem, sensível marcado.
  'test:laboratorioseguranca',
  // Laboratório da Yui, L3 (30/11): o ciclo de análise (agendamento por hora, "off" e flag; rodízio e pulo por hash; orçamento de propostas, passos, prazo e tamanho com modelo falso; pendências; resumo da manhã sem aviso individual; pré-rota "analisa o laboratório").
  'test:laboratoriociclo',
  // Laboratório da Yui, GitHub só de leitura (30/11): o cofre do token (permissão restrita, nunca volta), as rotas /v1/desktop/lab/github (auth, dono, 401 do GitHub recusado, limite de 10), as ferramentas yui_lab_github_* (só GET, só a lista, corte e segredo oculto) e o contexto do ciclo. Fetch dublê, nenhuma rede.
  'test:laboratoriogithub',
  // Laboratório da Yui, YuiLab Worker (01/12): a fila de arquivos entre o YuiBot e o worker sem privilégio, ponta a ponta (cliente, HMAC e esquema por operação, arquivo parcial ou trocado, junção e link na fila, pedidos simultâneos ou repetidos, diário e recuperação, proposta só com resposta válida). Projetos fictícios em pastas temporárias; pula com aviso sem o git do PC.
  'test:laboratorioworker',
  // Laboratório da Yui, YuiLab Worker (01/12): ACL das pastas da fila (parse de SDDL real, política com SDDL falso, ACL mudada depois da inicialização e icacls /deny de verdade em pastas temporárias), git do worker (manifesto de hashes, arquivo extra, cwd vazio, .git gitdir, reset e clean só na cópia, hooks e diff externo) e o processo filho de verdade.
  'test:laboratorioworkerseguranca',
  // Laboratório da Yui, testes NEGATIVOS permanentes (01/12, condição da Liz): o servidor recusa escape de caminho antes de enfileirar (nada em fila\pedidos), o worker não escreve fora da raiz, HMAC errado não executa, worker fora do ar não ativa caminho alternativo, somente leitura com classes 1-7 (commands.run e dev.write_apply_diff DENY, laboratório AUTO) e a instrução de não usar as ferramentas do computador. Pula com aviso sem o git do PC.
  'test:laboratorionegativos',
  // Laboratório da Yui no PC de produção (12/12): o agendamento do ciclo nos dois modos (processo único e cérebro separado), a pré-rota "propostas/analisa o laboratório" no cérebro, a prioridade baixa e o prazo rígido do worker, e o texto dos scripts de ativação e de isolamento (simulação, conta de serviço, pastas e portas negadas). Dublês, nenhuma conta nem ACL de verdade.
  'test:laboratorioneon',
  // Laboratório da Yui, cópia na hora (PR A de 14/12): receberCopia e removerCopia no worker e na fila (caminho estrito, SHA-256 das partes e dos arquivos, segunda passada do detector, troca por rename com diário, nada fora da raiz, junção nunca seguida), o gestor (fixa ou temporária, limites), a limpeza automática, as rotas /v1/desktop/lab/copias (desligadas = 404) e a política. Pastas temporárias, git de verdade, sem rede.
  'test:laboratoriocopianahora',
  // Etapa 4 (depois da revisão da Liz): entrega dos lembretes com estados e reconciliação, sem DM em dobro.
  'test:entregalembretes',
  // Etapa 5: a conversa do Discord pelo cérebro (chat.turn e chat.commit) e o contexto por horas no cérebro. A unidade roda num processo
  // só (prompt igual ao do processo único, ordem, idempotência, canal falso); a de ponta a ponta usa processos de verdade (~2 min).
  'test:chatturnunidade',
  // Menção sem mensagem "Processando...": só o "digitando" nativo (renova, teto, para no fim) e a resposta como mensagem nova.
  'test:digitando',
  'test:chatturn',
  // Etapa 6: a pesquisa inteira no cérebro, os limites de tokens por provedor, o "Processando..." guardado e o JSON de ferramenta do cérebro como
  // pedido. A unidade roda num processo só (com o canal de verdade e um cabo TCP cortado no meio da pesquisa); a de ponta a ponta usa processos
  // de verdade, com IA e busca falsas (~45 s).
  'test:pesquisaunidade',
  'test:pesquisa',
  // Etapa 6 (ajustes da Liz): a retomada da pesquisa sem repetição cega, a busca do /yui decidida pelo contexto, os limites de tokens
  // unificados (Discord e app) e o ajuste do painel no cérebro (num processo só); e a prova de que o bloqueio de integração externa dos
  // testes com processos de verdade funciona (rede, DNS, UDP e programas como o yt-dlp falham e ficam registrados).
  'test:retomadapesquisa',
  'test:bloqueioexterno',
  // Segunda revisão da Liz na etapa 6 (§12/§13 do relatório): a reserva configurável, o painel só no Discord (o app nunca herda), o
  // AI_MAX_TOKENS inválido no log e no diagnóstico (a mesma regra no Discord e no app) e a cota por hora em disco no cérebro (num processo só).
  'test:cotalimites',
  // Etapa 7: os comentários fora da fila (/steam_jogo e /converter_moeda) no cérebro. A unidade roda num processo só (o pedido igual ao do
  // processo único, o cérebro isolado, o canal de verdade, o interactionCreate de verdade); a de ponta a ponta usa processos de verdade, com
  // IA e Discord falsos (comandos de barra) e o bloqueio de integração externa (~60 s).
  'test:comentariosunidade',
  'test:comentarios',
  'test:tarefascerebro',
  // Etapa 8 (antes do piloto no app, revisão da Liz): a cota de busca por hora em disco TAMBÉM no processo único, com o dono do arquivo e a trava (num
  // processo só e com processos de verdade, sob o bloqueio de integração externa); o endpoint do diagnóstico (só leitura, só o dono, sem nenhum
  // conteúdo privado); e o /steam_jogo de ponta a ponta com processos de verdade (reinício, falhas, prazo e conteúdo privado fora dos logs) (~55 s).
  'test:cotahora',
  'test:diagnostico',
  'test:steamjogo',
  // Etapa 8, rodada depois da revisão da Liz (§12): falhar fechado na pesquisa (nenhuma busca sem o dono da cota e sem o registro persistente, nos quatro caminhos,
  // pública e privada) e a reutilização sem cobrança com as condições da Liz (a privada nunca é compartilhada); a separação dos testes externos (o registro único
  // tests/externos.json, o bloqueio em TODA suíte normal e a prova de que nenhum teste externo está aqui); e a versão da CI do teste semanal do Reddit, com a
  // resposta GRAVADA (a de rede real é externa e opt-in).
  'test:falhafechada',
  'test:cobertura-bloqueio',
  // A divisão da CI em partes (18/12/2026): nenhuma suíte some nem roda duas vezes, e o arquivo do GitHub Actions pede as mesmas partes. Só contas.
  'test:cipartes',
  'test:weeklygravado',
  // Etapa 8, rodada de fechamento depois da 3ª revisão da Liz (§14): quem esperava uma busca pública cancelada pelo dono dela pode fazer a PRÓPRIA busca (reserva e
  // diário próprios, uma nova tentativa só), num processo só, com buscador falso, cota em disco numa pasta temporária e sob o bloqueio de integração externa. (O
  // test:buscaapp, da busca do agente de código, saiu com os restos da aba Código em 27/11/2026.) O test:soak2h (2 horas, MANUAL) NÃO está aqui: fora da CI, como o test:importarmemoria.
  'test:buscacancelada',
  // Etapa 9 (perfis de IA no Motor 0, só com o OmniRoute FALSO): as peças puras (configuração validada, os dois leitores do cabeçalho de decisão, o seletor, o motor do agente, o diagnóstico e a
  // preservação); a rota contra o servidor falso em loopback (a seleção, o privado com falha fechada, o fallback, o segredo plantado, a concorrência, o reinício e o isolamento entre pessoas); e
  // os processos de verdade (cérebro e bot com Discord falso e o OmniRoute falso, sob o bloqueio de integração externa).
  'test:perfisiaunidade',
  'test:perfisiarota',
  // B2.2 e B2.8: registro central de ferramentas, contratos, cobertura, permissão ausente, queda do OmniRoute e idempotência do approvalManager (só metadados e dublês; sem rede).
  'test:b2estrutura',
  // B2.3 + B2.6: fachada única de orquestração (YUI_FACHADA, padrão off) e adaptadores dos pontos de entrada, só com dublês.
  'test:b2fachada',
  'test:fased',
  // Fase E: tarefas persistentes (YUI_TAREFAS, padrão off): banco WAL numa pasta temporária, fachada real com registro de teste, dublês (sem rede).
  'test:tarefas',
  // Integração das tarefas persistentes com o filtro de avisos de verdade (ciclo completo, silêncio, teto, impedimento, reinício, troca de modo, canal falho). Pasta temporária, dublês, sem rede.
  'test:tarefas-integracao',
  // Integração do filtro de avisos de verdade com o agrupador (regras por classe à noite, os dois juntos às 07:00). Pasta temporária, sem rede.
  'test:avisos-integracao',
  // Saneamento: as frases reais que falhavam (resposta cortada, datas, "adia para 15h", "das 14 às 16", "minhas tarefas", objetivos só anotados, senha na memória). Sem rede.
  'test:saneamento',
  // Resposta cortada pelo limite de tokens: a Yui pede a continuação e emenda, ou avisa (Gateway de verdade com provedor falso; sem rede, sem IA).
  'test:respostacortada',
  // Consertos médios do bot (10/12/2026): gravação atômica das configurações, apelação de ban, termos 1x/hora, placa de vídeo no "roda no meu PC", Twitch desligada, valor do câmbio, imagens. Sem rede.
  'test:consertosmedios',
  // Fase G: automelhoria (YUI_AUTOMELHORIA, padrão off): propostas a partir de sinais, área isolada e pacote de revisão com git, IA e testes dublês (sem rede).
  'test:automelhoria',
  'test:sync-offline',
  'test:b2security',
  'test:b2integrado',
  'test:b2migracao',
  'test:perfisiaprocessos',
  // Etapa 10 (piloto do app, só local): "Reiniciar a Yui" com os dois processos (o pedido vai ao supervisor; supervisor com processos falsos e o lado do filho; o chat do app com o
  // perfil de IA contra o OmniRoute falso; num processo só) e a ponta a ponta com o supervisor, o cérebro e o bot de verdade (Discord e IA falsos, ~15 s).
  'test:pilotoapp',
  'test:reinicioprocessos',
  // Etapa 12 (voz pelo OmniRoute): a unidade (configuração, preparação do texto, o provedor com fetch falso: corpo, chave, falhas, teto, cache, estilo, MP3, e o lugar dele no
  // motor: ordem de reserva e porta de privacidade) e a integração com o OmniRoute FALSO em loopback (aberto pelo teste; corpo exato, WAV tocável, cada falha caindo no próximo
  // provedor, segredos fora do log, o caminho inteiro initTts -> speakVoiceReply -> PCM do Discord). Os dois num processo só, sob o bloqueio de integração externa.
  'test:ttsgemini',
  'test:ttsaospoucos',
  'test:ttsomniroute',
  'test:ttsomnirouteint',
  'test:tts429',
  'test:recusageral',
  'test:painelconfig',
  'test:recarga',
  // Recarga sem reinício, etapa 2 (12/12/2026): cada parte que só lia um ajuste ao ligar é religada sozinha quando o painel muda a chave dela (dublês, num processo só).
  'test:recargamodulos',
  'test:areaslivres',
  'test:painelservidor',
  // Etapa 15 (Google, SOMENTE LEITURA, desligado, só com um Google FALSO em loopback): a unidade (os endereços só em um arquivo, o arquivo da autorização restrito e atômico, o
  // autenticador com o invalid_grant avisando uma vez, a Agenda e as Tarefas no fuso, os dados cercados, a pré-rota só do dono em conversa privada, o Gmail travado, o relatório
  // matinal igual sem a chave) e o script de autorização única de verdade (PKCE, state, o retorno em 127.0.0.1, o arquivo restrito).
  'test:google',
  'test:googlecontinuacao',
  'test:googleautorizar',
  'test:meucanal',
  'test:googleescrita',
  'test:googlesemana',
  'test:googlesemanaconversa',
  // Etapa 17 (itens 6 e 7, só PREPARO, tudo desligado por chave e sem efeito): o contrato único canal <-> cérebro (pedido e resposta estritos, papel nunca vindo do pedido, tamanho e estilo por canal), o
  // adaptador de YouTube Live contra um servidor FALSO em loopback (estados, quando falar, cota, 200 caracteres, o chat nunca manda), as tarefas do Yui Dev (máquina de estados, branch isolada, push só da branch,
  // pacote de revisão), a sonda de hardware com saídas simuladas e o ponto de ligação da IA local (perfil `local` continua recusado). Nenhuma abre programa nem fala com serviço de verdade (~5 s no total).
  'test:canais',
  'test:canalyoutube',
  // A live ligada de ponta a ponta (YouTube e OAuth FALSOS em loopback, IA falsa): comandos do dono, laço, avisos, reinício, credencial e o script de autorização.
  'test:youtubeservico',
  // A leitura do chat em FLUXO (gRPC, servidor falso em loopback) e a reserva na consulta, o ritmo pela duração, a cota por conexão e o fechamento sem handles abertos
  'test:youtubefluxo',
  // A Yui falando no chat da live a pedido do dono (texto dela, filtros, cota, falha), o tchau ao sair/desligar e a trava anti-alucinação de ação externa
  'test:livefalar',
  // Backup puxado para o Neon e reserva fria (scripts/neon-*.ps1): sintaxe e parametros dos .ps1, a decisao de ativar (recusa se o notebook responde), o selo do manifesto e a escolha do ultimo backup completo.
  'test:neonscripts',
  // Fase B do interpretador de intenção (SÓ OBSERVAÇÃO, desligado por padrão, IA FALSA): esquema, prompt sem dado pessoal, timeout, disjuntor, perfil `interpretar`, só o dono, hash do texto, rotação, não bloqueia a resposta, a ligação no cérebro, o relatório e a bateria de frases.
  'test:interpretador',
  // Fase C do interpretador (YUI_INTERPRETADOR=ativo, pronta e DESLIGADA por padrão, IA falsa e Google falso): as leituras (agenda, horários livres, tarefas, lembretes, listas, memória, clima) pelos mesmos caminhos das pré-rotas, o assunto em curso, a pergunta de confiança média, a escrita que nunca executa, terceiros/voz nunca, timeout e `observar`/`off` inalterados.
  'test:interpretadorativo',
  // Triagem local e reserva Gemini -> Groq do interpretador (IA falsa, fetch falso, sem rede): a triagem generica/pessoal/incerta por código, os campos `reserva` e `retencaoZero` do perfil, a cadeia e o índice da chamada, falha de operação que passa à reserva (confiança baixa nunca), pessoal e incerta nunca ao Gemini, disjuntores independentes, prazos e o registro sem o texto.
  'test:interpretadortriagem',
  // O laço da DM do dono (YUI_LACO_DM, desligado por padrão; IA, Google e política dublês, lembretes em pasta temporária): sucesso conferido, recuperação na 2ª tentativa, falha persistente sem "feito" falso, bloqueio, aprovação
  'test:lacodm',
  // O humor na hora certa na DM do dono (YUI_HUMOR, desligada por padrão; IA dublê, sem rede): o clima lido pelo código, o texto do prompt e a chave desligada igual a antes
  'test:humor',
  // O que a fala do dono manda guardar na memória (sem IA; banco temporário, sem rede): pergunta, negação e fala dos outros ficam de fora; pedido, gosto e nome entram com o texto certo
  'test:captura',
  // Lembrar pelo sentido: a busca da memória com os sinônimos que o modelo manda (sem IA; lembranças inventadas, banco temporário, sem rede)
  'test:memoriasentido',
  // A rotina do dono (YUI_ROTINA): o que se repete na agenda e nos lembretes vira pergunta, e só o "sim" grava (agenda inventada, relógio falso, sem IA e sem rede)
  'test:rotina',
  'test:agendaconversa',
  'test:agendacor',
  // A ponte de conversa entre a DM do dono e o Yui Desktop (YUI_PONTE_DE_CONVERSA, desligada por padrão; IA falsa, só RAM, nada em disco, sem rede): 3 trocas por lado, 2 horas, cortes, dado marcado, só o dono, esquecer tudo
  'test:ponteconversa',
  'test:devtarefas',
  'test:sondahardware',
  // A rota privada com IA local (YUI_IA_LOCAL_PRIVADA, desligada por padrão): a chamada privada tenta o modelo local ANTES da cadeia e cai para ela na mesma chamada (computador fora,
  // prazo, resposta vazia, só raciocínio, JSON quebrado, pedido grande), o disjuntor, a pública que nunca passa por ali e a chave desligada que não muda nada; servidor FALSO em 127.0.0.1.
  'test:ialocalprivada',
  // Etapa 11 (clima como ferramenta própria e pesquisa por intenção no chat, só no cérebro): o detector do clima; o cliente e o serviço do Open-Meteo contra um servidor FALSO em
  // loopback (a cota por hora, o cache, as falhas); o detector e a política da pesquisa por intenção (chave x dono/membro x DM/servidor x YUI_PRIVATE_SEARCH); e o chat.turn, a fila do
  // llmHandler e o /yui de ponta a ponta com a IA, o buscador e o Open-Meteo falsos. Todos num processo só, sob o bloqueio de integração externa.
  'test:climadeteccao',
  'test:climacliente',
  'test:intencaobusca',
  'test:climaintencao',
  // Etapa 13 (preparar o perfil privado de IA para ser ligado depois; continua DESLIGADO): a rota de administração que só PEDE a nova verificação da rota privada (só o dono, com a confirmação,
  // auditada, com limite de repetição; nunca desbloqueia direto; num processo só, com o OmniRoute falso) e o script do dono que testa o cabeçalho X-OmniRoute-Decision (processos de verdade
  // contra o servidor falso, com o bloqueio de integração externa e a prova de que a chave nunca é impressa).
  'test:rotaprivadaadmin',
  'test:scriptcabecalho',
  // Etapa 16 (proatividade, tudo desligado por padrão): os monitores de busca do dono e os alertas por evento. A unidade roda num processo só (o buscador é um dublê do fetch,
  // a cota e o relógio são injetados); a de ponta a ponta usa processos de verdade (cérebro e bot, Discord, IA e busca falsos, sob o bloqueio de integração externa).
  'test:monitoresunidade',
  'test:monitores',
  // Prova de IDENTIDADE do servidor para o app (GET /v1/identidade: assinatura Ed25519 de um desafio com a chave privada que só o servidor tem): a rota desligada e ligada, o nonce, o limite de
  // repetição por origem, o sigilo da chave privada (nunca no corpo, em log nem no repositório) e o gerador da identidade (permissão restrita, nunca sobrescreve sem --forcar). Num processo só, sem rede.
  'test:identidadeapi',
  // Lacunas do painel, item 1 (26/11/2026): a ferramenta DESLIGADA no servidor vale em todos os caminhos (o módulo puro, a fila de verdade do llmHandler com a Porta G,
  // a Porta T e o atalho da música do status, o /yui e o "+yui musica"); a DM não muda. Num processo só, sem rede, server_tools.json e lembretes numa pasta temporária.
  'test:ferramentadesligada',
  // Lacunas do painel, entrega B (26/11/2026): as leituras só do dono e só de leitura (GET /v1/admin/live, /google, /planos e /avisos e o grupo "Contas da Yui" das
  // Integrações). As vistas com fontes envenenadas, a live contra o YouTube falso, o Google contra o Google falso, planos e fila em pasta temporária, as rotas HTTP
  // (dono x membro, nada de segredo nem conteúdo) e o cérebro separado com o bot. Num processo só, sem rede de fora.
  'test:painelleituras',
  // Painel v2, etapa 4 (29/11/2026): o resumo leve da Central (GET /v1/painel/resumo) e o módulo puro resumoDaYui.js: nove fontes em paralelo com prazo, falha isolada, cache de 4 s,
  // só fatos e contagens (nada de segredo), a ação painel.resumo na matriz, só o dono e a negada na auditoria. Num processo só, sem IA nem rede.
  'test:painelresumo',
  // Lacunas do painel, item 6 (26/11/2026): a configuração da IA do painel do Discord (/yui-criador e /yui-config_ia) e a do painel web gravam no MESMO cofre.
  // Processo único e cérebro separado pelo canal de verdade: grava, relê, sobrevive ao reinício, a cadeia do bot usa na próxima chamada; não dono, fora da faixa,
  // cofre travado e cérebro fora não gravam. Num processo só, sem rede, cofre e auditoria numa pasta temporária.
  'test:painelia',
  // Lacunas do painel, entrega D, item 9 v1 (27/11/2026): GET /v1/admin/gta, só do dono e só de leitura. A vista com o dado envenenado (só o resumo legível,
  // Reddit desligado como "desligado"), o leitor do bot contra os bancos do GTA de verdade numa pasta temporária, a rota HTTP (dono x membro, sem o texto do
  // post nem a análise da IA) e o cérebro separado (pede ao bot e limpa de novo). Num processo só, sem rede de fora.
  'test:painelgta',
  // Lacunas do painel, entrega D, item 12 (27/11/2026): listas pessoais, skills e continuidade, só do dono. As vistas envenenadas, o arquivo das listas (só o do
  // dono, sem renomear o estragado), o catálogo de skills em pastas temporárias, a memória pessoal de verdade (só project e decision do próprio dono), as rotas
  // HTTP (o apagar com confirmação, no routeGuard, auditoria sem o texto) e o cérebro (tudo local, nada ao bot). Num processo só, sem rede.
  'test:paineltransparencia',
  // Lacunas do painel, entrega E, parte 1 (27/11/2026; itens 3 v2 e 4 v2): aprovar e recusar planos (a MESMA decidir() dos botões da DM, com YUI_PLANOS_PAINEL)
  // e entrar e sair da live do YouTube (o MESMO comando da conversa) pelo painel, só do dono e no routeGuard. O serviço dos planos do cérebro de verdade sobre um
  // canal falso, a live contra o YouTube falso, a política em enforce, o processo único, o cérebro (nada ao bot) e o bot separado. Num processo só, sem rede de fora.
  'test:painelacoes',
  // Lacunas do painel, entrega E, parte 2 (27/11/2026; item 9 v2): republicar o GTA mais recente num servidor, no canal configurado, pelas MESMAS funções de publicação
  // do agendador. O publicador contra os bancos de verdade numa pasta temporária e um Discord falso, o lado do bot com um publicador falso, a rota (dono x membro,
  // limite de 10 min, auditoria sem conteúdo, routeGuard e enforce) e o cérebro separado com o bot. Num processo só, sem rede, sem Discord de verdade.
  'test:painelrepublicar',
  // Lacunas do painel, entrega E, parte 2 (27/11/2026; item 10): o rádio completo pelo painel (iniciar sem ninguém na call, pular, tocar com as opções da busca
  // ambígua e a fila), com o rádio falso na rota e o radioManager de verdade sobre o player, os bancos, a voz e o Discord falsos. Num processo só, sem áudio nem rede.
  'test:painelradio',
  // Lacunas do painel, entrega F, parte 2 (27/11/2026; item 14): reautorizar o Google pelo painel (YUI_GOOGLE_REAUTORIZAR_PAINEL), só do dono e no routeGuard. O fluxo
  // completo contra o Google FALSO (PKCE de verdade), o arquivo novo e o auth.js voltando a renovar com ele, o uso único, state errado, endereço de outra porta ou
  // host, sessão vencida, Gmail nunca pedido nem gravado, sem arquivo, chave desligada, não dono, limite, enforce, o cérebro e o bot; nada de segredo nas respostas,
  // na auditoria nem nos logs. Num processo só, pasta temporária, sem rede de fora.
  'test:painelgoogle',
  'test:painelescritas',
  'test:painelconfirmacao',
  // CI COMPLETA (28/11/2026): as suítes offline que existiam no package.json mas nunca entraram aqui. Os que acessam serviços, voz, áudio ou programas de verdade
  // continuam FORA, no registro tests/externos.json (npm run test:externos); o que ficou de fora e o motivo estão em README_TESTES.md ("Fora do CI e por quê").
  // Pesquisa na web, limites de texto e de entrada: o agente de pesquisa, a fila, as entradas (/yui, +yui, app), os prompts e a lista de mods (Modrinth gravado). Sem rede.
  'test:searchintent', 'test:research', 'test:researchqueue', 'test:researchentries', 'test:researchfixes', 'test:researchfixesqueue', 'test:llmprompts', 'test:leftoversfinal', 'test:modlist',
  'test:searchlimits', 'test:llmlimits', 'test:embedlimits', 'test:uploadlimit', 'test:inputlimits', 'test:longreplylimits', 'test:interactionlimits', 'test:textinputs', 'test:interacaovencida', 'test:http413',
  'test:embedpanels', 'test:embedpublish', 'test:audiofit', 'test:longreply', 'test:lists', 'test:dbatomic', 'test:docssync',
  // TTS: motor, saída, provedores (Azure e Edge com dublês) e o lado da IA (test:tts-ia). Os que abrem a voz do Windows, o ffprobe ou processos filhos de TTS ficam nos externos.
  'test:tts-engine', 'test:tts-output', 'test:tts-azure', 'test:tts-edge', 'test:tts-ia', 'test:tts-dsp',
  // GTA Online, rádio, vídeo e mídia: leitores, notícias, tradução e o semanal do Reddit com a resposta gravada (RSS e navegador falsos). Sem rede.
  'test:vision', 'test:gtachat', 'test:gtabase', 'test:gtacars', 'test:ask-gtacars', 'test:conhecimento', 'test:letraconversa', 'test:veiculosconversa', 'test:radiochat', 'test:translate', 'test:newswirepick', 'test:social',
  'test:weekly-reddit', 'test:voicerobust', 'test:vozreentrar', 'test:voznatural', 'test:chamadafalada', 'test:youtubeengine', 'test:youtubelive', 'test:binaries-spotdl',
  // Operação: ponte do BDS (BDS de mentira), backup para fora do PC, importação de memória, pendências da integração, reconexão do Discord e bootstrap limpo.
  'test:bdsproxy', 'test:backupoffsite', 'test:importarmemoria', 'test:pendencias', 'test:discordreconnect', 'test:cleanbootstrap',
  // Scripts do PowerShell (Windows): as decisões do supervisor, a troca atômica do painel e o atualizador no modo dois processos (código em pasta temporária, token falso).
  'test:supervisor', 'test:atualizarpainel', 'test:atualizador',
  // Presença viva (YUI_PRESENCA_VIVA, desligada): o status do Discord com o que acontece de verdade. Chave desligada idêntica a hoje, lista de canais pelo chat só do dono (domínios oficiais, @handle resolvido antes de gravar), feed do YouTube sem anunciar o passado, live com prioridade e saída ao acabar ou em 6 h, frase da IA validada por código com modelo de reserva, título hostil, teto diário, frases pensadas e a prioridade em activity.js. Dublês, sem rede.
  'test:presenca-viva',
  // Assunto na DM (YUI_DM_ASSUNTO, desligada): a Yui puxa conversa com o dono a partir de acontecimentos reais. Chave desligada idêntica a hoje, linha de base, uma DM por acontecimento, teto por dia, intervalo, silêncio, dono ativo, sem resposta, IA falha, frase inválida, link posto pelo código, título hostil, bônus do GTA, pausa pelo chat, entrega com estados e o histórico da DM. Dublês, sem rede.
  'test:dm-assunto',
  // Memória prática (YUI_LEMBRANCAS_SEMPRE e YUI_SUGERIR_LEMBRANCA, desligadas): as lembranças curtas do dono sempre na conversa privada dele, e a pergunta no fim de uma conversa longa na DM, que só grava com o "sim". Chaves desligadas idênticas a hoje, só o dono, nada sensível, tetos, validação do que a IA propõe e o caminho inteiro no cérebro de verdade. Relógio, IA e entrega dublados; bancos temporários; sem rede.
  'test:memoriapratica',
  'test:avisospessoais',
  'test:avisocomacao',
  'test:lembreteadiado',
  // Fazer sozinha o que o dono já liberou (YUI_DM_ASSUNTO_SOZINHA, padrão off): a permissão, o aviso do que foi feito e o "desfaz", com um Google falso em loopback. Sem rede, sem Discord e sem IA.
  'test:fazersozinha',
  // Sinal de vida (YUI_SINAL_DE_VIDA_URL, sem endereço = desligado): a batida num serviço externo só com cérebro, bot, Discord e canal de pé; GET vazio, endereço nunca no log. Com fetch falso, sem rede.
  'test:sinaldevida',
];

function argvOf(command) {
  const parts = command.trim().split(/\s+/);
  if (parts[0] !== 'node' && parts[0] !== 'powershell') throw new Error(`só scripts "node ..." ou "powershell ..." são aceitos: ${command}`);
  return parts.slice(1).map((p) => p.replace(/^"|"$/g, ''));
}

/** Suítes que, sozinhas, passam de 2 min (as esperas reais da fila de pesquisa): prazo maior que os 180 s de todas as outras, para não falharem numa máquina carregada. */
const PRAZO_MS = { 'test:researchqueue': 360_000 };

const args = process.argv.slice(2);
const pedidoDeParte = args.find((a) => a.startsWith('--parte'));
const parte = pedidoDeParte === undefined ? null : lerParte(pedidoDeParte.slice('--parte='.length)); // mal escrita = erro na hora, nunca "nenhuma suíte"
const escolhidas = parte ? dividir(SUITES, parte.total)[parte.parte - 1] : SUITES;
if (parte) console.log(`parte ${parte.parte} de ${parte.total}: ${escolhidas.length} das ${SUITES.length} suítes`);
const filter = args.find((a) => !a.startsWith('--parte')) ?? '';
const results = [];
const registro = lerRegistro();
for (const name of escolhidas) {
  if (filter && !name.includes(filter)) continue;
  if (!scripts[name]) { results.push({ name, status: 'AUSENTE', ms: 0 }); continue; }
  const t0 = Date.now();
  // Como esta suíte roda: com o bloqueio dela mesma (proprio), SOB o bloqueio que o CI abre (envolvida) ou declarada no registro (veja o topo)
  const como = classificarSuite(name, { scripts, registro, raiz: root });
  let argv = argvOf(scripts[name]);
  // Scripts do PowerShell (Windows PowerShell 5.1, do próprio sistema): o bloqueio por --import é do Node e não se aplica; o modo vem do registro (declarada) ou do próprio .ps1 (proprio)
  const programa = scripts[name].trim().startsWith('powershell') ? 'powershell.exe' : process.execPath;
  let envExtra = {};
  let bloqueio = null;
  let pastaBloqueio = null;
  if (como.modo === 'envolvida') {
    pastaBloqueio = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-ci-bloqueio-'));
    bloqueio = criarBloqueio(pastaBloqueio, { teste: name, liberar: liberarDe(como.excecoes) });
    argv = [...bloqueio.argv, ...argv];
    envExtra = { NODE_ENV: 'test', ...bloqueio.env(name) };
  }
  const rodar = () => spawnSync(programa, argv, { cwd: root, encoding: 'utf8', timeout: PRAZO_MS[name] ?? 180_000, env: { ...process.env, NO_COLOR: '1', ...envExtra } });
  let r = rodar();
  // Travou até o prazo (já aconteceu na máquina do GitHub com uma suíte de 0,2 s, depois do último teste): roda de novo UMA vez. Teste que falha não é repetido.
  const travou = r.error?.code === 'ETIMEDOUT';
  if (travou) { console.log(`⏳ ${name} passou do prazo; rodando de novo (uma vez)`); r = rodar(); }
  const tentativas = bloqueio ? bloqueio.lista() : [];
  const usosDasExcecoes = bloqueio ? bloqueio.resumo() : [];
  if (pastaBloqueio) { try { fs.rmSync(pastaBloqueio, { recursive: true, force: true, maxRetries: 3 }); } catch { /* sobra em %TEMP%: inofensiva */ } }
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  const okSummary = /\b(\d+) testes? OK\b|ℹ fail 0|\bpass \d+/.test(out);
  const libuvExit = /UV_HANDLE_CLOSING/.test(out) && okSummary && !/AssertionError|ℹ fail [1-9]|✖/.test(out);
  // Qualquer tentativa de integração externa bloqueada derruba a suíte, mesmo que ela tenha passado (nenhum teste normal acessa algo de fora em silêncio)
  const passed = (r.status === 0 || libuvExit) && tentativas.length === 0;
  const aviso = tentativas.length ? `\n[bloqueio de integração externa] ${tentativas.length} tentativa(s) bloqueada(s) em ${name}:\n${tentativas.slice(0, 10).map((l) => JSON.stringify(l)).join('\n')}` : '';
  const nota = [r.status !== 0 && libuvExit && tentativas.length === 0 ? 'aborto do libuv ao sair (tolerado)' : '', como.modo === 'envolvida' ? 'sob o bloqueio' : '', travou ? 'travou e rodou de novo' : '', tentativas.length ? `${tentativas.length} tentativa(s) externa(s)` : ''].filter(Boolean).join('; ');
  results.push({ name, status: passed ? 'ok' : 'FALHOU', ms: Date.now() - t0, note: nota, modo: como.modo, usos: usosDasExcecoes, out: passed ? '' : `${out.split('\n').slice(-25).join('\n')}${aviso}` });
  console.log(`${passed ? '✔' : '✖'} ${name} (${((Date.now() - t0) / 1000).toFixed(1)}s)${nota ? ` — ${nota}` : ''}`);
}

const failed = results.filter((r) => r.status !== 'ok');
for (const f of failed) console.log(`\n── ${f.name}: ${f.status}\n${f.out ?? ''}`);
const porModo = (m) => results.filter((r) => r.modo === m).length;
console.log(`\n${results.length - failed.length}/${results.length} suítes OK${failed.length ? `; falharam: ${failed.map((f) => f.name).join(', ')}` : ''}`);
if (!filter) console.log(`bloqueio de integração externa: ${porModo('proprio')} suíte(s) com o bloqueio próprio, ${porModo('envolvida')} sob o bloqueio do CI, ${porModo('declarada')} declarada(s) no registro (tests/externos.json)`);
process.exit(failed.length ? 1 : 0);
