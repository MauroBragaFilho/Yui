// B2.2: as 21 ferramentas oferecidas ao modelo no Discord (src/data/mcp_tools.json). Só metadados; a execução continua no llmHandler.js. Inventário B2.2 §3.
// Só 4 passam hoje pelo guardToolCall (discordGuard): as demais ficam fora do fluxo central e aparecem em lacunas().
import { ferr, C } from './_ajuda.js';

const M = { origem: 'mcp', dono: false, canais: C.DISCORD };
const MEMBRO_FORA = 'fora do guardToolCall (discordGuard cobre só 4 ferramentas); nasce sem política';

export const FERRAMENTAS_DO_MODELO = [
  ferr({ ...M, id: 'search_and_download_music', desc: 'Busca e baixa música em alta qualidade pelo catálogo do Deezer e envia o arquivo no canal.', risco: 2, op: 'create', rev: 'c', idem: false, params: 'query:string,selected_index:number', matriz: 'media.download', central: true, efeitos: ['arquivo temporário criado', 'arquivo enviado no canal'], timeout: 120_000 }),
  ferr({ ...M, id: 'download_audio', desc: 'Baixa o áudio de um link (yt-dlp) e envia o arquivo.', risco: 2, op: 'create', rev: 'c', idem: false, params: 'url:string!', matriz: 'media.download', central: true, efeitos: ['arquivo temporário criado', 'arquivo enviado no canal'], timeout: 120_000 }),
  ferr({ ...M, id: 'download_video', desc: 'Baixa um vídeo de um link, pode comprimir, e envia o arquivo.', risco: 2, op: 'create', rev: 'c', idem: false, params: 'url:string!,include_description:boolean', matriz: 'media.download', central: true, efeitos: ['arquivo temporário criado', 'arquivo enviado no canal'], timeout: 180_000 }),
  ferr({ ...M, id: 'search_game', desc: 'Busca repacks de jogos e devolve links de torrent com menu de escolha (conteúdo sensível).', risco: 1, params: 'game_name:string!,direct:boolean,provider:string=any|fitgirl|dodi', dados: 'sensitive', lacuna: 'sem linha na matriz e sem guardToolCall' }),
  ferr({ ...M, id: 'search_web', desc: 'Pesquisa na web pelo agente de pesquisa (as palavras saem para o buscador).', risco: 1, params: 'query:string!', efeitos: ['as palavras da consulta saem para o buscador'], dados: 'sensitive', lacuna: 'as travas são do researchAgent (portão, cota, scrubQuery), não da matriz' }),
  ferr({ ...M, id: 'generate_reply', desc: 'A resposta em texto do modelo (não desligável, sem efeito).', risco: 1, params: 'content:string!', semEfeito: true, central: true, idem: true }),
  ferr({ ...M, id: 'show_bot_menu', aliases: ['get_help'], desc: 'Mostra o painel de ajuda do bot (o llmHandler aceita também o nome get_help).', risco: 1, params: 'context:string!=geral|regras|sobre', semEfeito: true, central: true, dados: 'public' }),
  ferr({ ...M, id: 'generate_image', desc: 'Gera imagem por provedor externo, com filtro de conteúdo impróprio e cota por hora.', risco: 2, op: 'create', rev: 'n', idem: false, params: 'prompt:string!,negative_prompt:string!,width:integer,height:integer', matriz: 'chat.generate_image', central: true, efeitos: ['provedor externo de imagem recebe o texto'], timeout: 65_000 }),
  ferr({ ...M, id: 'check_steam', desc: 'Consulta a Steam sobre um jogo.', risco: 1, params: 'game:string!', dados: 'public', lacuna: MEMBRO_FORA }),
  ferr({ ...M, id: 'convert_currency', desc: 'Calcula a cotação entre duas moedas (não move dinheiro).', risco: 1, params: 'amount:number!,from:string!,to:string!', dados: 'public', lacuna: MEMBRO_FORA }),
  ferr({ ...M, id: 'ia_automod', desc: 'O modelo propõe banir o autor da mensagem; em modo auto o código bane de fato.', risco: 3, op: 'update', rev: 'r', idem: true, params: 'reason:string!,severity:string!=low|medium|high', conf: 'ask', efeitos: ['altera o acesso de terceiros (ban)', 'embed enviado ao banido'], lacuna: 'fora da matriz e do guardToolCall; com YUI_AUTOMOD_AI_BAN=auto o código bane sozinho' }),
  ferr({ ...M, id: 'join_voice_call', desc: 'Entra no canal de voz de quem pediu.', risco: 2, op: 'execute', rev: 'r', idem: true, efeitos: ['entra no canal de voz'], lacuna: 'fora da matriz; permissões do membro não verificadas' }),
  ferr({ ...M, id: 'leave_voice_call', desc: 'Sai da call do servidor.', risco: 2, op: 'execute', rev: 'r', idem: true, efeitos: ['sai do canal de voz'], lacuna: 'fora da matriz' }),
  ferr({ ...M, id: 'radio_voice_stt', desc: 'Chave de funcionalidade do reconhecimento de voz do rádio (não é chamada pelo modelo).', risco: 1, semEfeito: true, central: true, ligada: true }),
  ferr({ ...M, id: 'voice_tts', desc: 'Chave de funcionalidade da fala (desligar interrompe a fala do servidor).', risco: 1, semEfeito: true, central: true }),
  ferr({ ...M, id: 'get_current_music', desc: 'Lê a atividade musical do Discord da pessoa; com download, baixa e envia a faixa.', risco: 2, op: 'create', rev: 'c', idem: false, params: 'download:boolean', efeitos: ['com download: arquivo temporário e envio no canal'], lacuna: 'o download equivale a media.download, mas aqui não passa pelo guard' }),
  ferr({ ...M, id: 'check_game_info', desc: 'Consulta informações de um jogo (Steam e outras fontes).', risco: 1, params: 'game:string!', dados: 'public', lacuna: MEMBRO_FORA }),
  ferr({ ...M, id: 'check_pc_compatibility', desc: 'Compara as especificações do PC com os requisitos de um jogo.', risco: 1, params: 'game:string!,cpu:string,gpu:string,ram:string', dados: 'public', lacuna: MEMBRO_FORA }),
  ferr({ ...M, id: 'gta_online', desc: 'Resumo do GTA Online (semanal, diário ou notícias).', risco: 1, params: 'tipo:string!=semanal|diario|noticias', dados: 'public', lacuna: MEMBRO_FORA }),
  ferr({ ...M, id: 'listar_lembretes', desc: 'Lista os lembretes da própria pessoa.', risco: 1, lacuna: 'fora da matriz (travas do domínio: escopo por pessoa)' }),
  ferr({ ...M, id: 'criar_lembrete', desc: 'Grava um lembrete que avisa por DM no horário.', risco: 2, op: 'create', rev: 'r', idem: false, params: 'quando:string!,texto:string!', efeitos: ['lembrete gravado', 'aviso por DM no horário'], lacuna: 'fora da matriz; sem idempotência (duas chamadas criam dois lembretes)' }),
];
