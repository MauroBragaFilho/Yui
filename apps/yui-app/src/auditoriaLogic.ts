/**
 * O dicionário ÚNICO dos eventos da auditoria (Fase 1 do painel, regra R9 da matriz): a "Atividade recente" do Início e a seção Auditoria do Admin
 * mostram o mesmo nome para o mesmo evento. Só muda a APRESENTAÇÃO: os eventos gravados e os identificadores não mudam, e um evento antigo ou
 * desconhecido continua legível (nome do grupo pelo prefixo e, na Auditoria, o identificador técnico ao lado).
 * Sem React e sem rede (testável em Node).
 */

export interface EventView {
  label: string;
  icon: string;
  tone: 'normal' | 'good' | 'bad';
  /** true = o evento está no dicionário; false = nome do grupo (prefixo) ou o próprio identificador. */
  exato: boolean;
}

type Vista = Omit<EventView, 'exato'>;
const v = (label: string, icon: string, tone: Vista['tone'] = 'normal'): Vista => ({ label, icon, tone });

const EXATOS: Record<string, Vista> = {
  // Conversa e memória
  'api.chat': v('Conversa pelo app', 'chat_bubble'),
  'api.prerota': v('Comando reconhecido no app', 'chat_bubble'),
  'letra.pedido': v('Letra de música pedida', 'chat_bubble'),
  'api.sync.acoes': v('Ações offline sincronizadas', 'sync'),
  'api.agent': v('Pedido ao agente pelo app', 'chat_bubble'),
  'api.imagem': v('Imagem pelo Chat do app', 'chat_bubble'),
  'memory.write': v('Memória atualizada', 'psychology'),
  'memory.read': v('Memória consultada', 'psychology'),
  'memory.forget': v('Lembrança apagada', 'delete'),
  'memory.forgetAll': v('Memória apagada', 'delete'),
  'memory.v2.corrigido': v('Lembrança corrigida pelo chat', 'psychology'),
  'context.forgetAll': v('Contexto das conversas apagado', 'delete'),
  'memory.admin.list': v('Pessoas com memória consultadas', 'psychology'),
  'memory.admin.inspect': v('Memória de uma pessoa consultada', 'psychology'),
  'memory.admin.content': v('Conteúdo da memória de uma pessoa consultado', 'psychology'),
  'memory.admin.forget': v('Lembrança de uma pessoa apagada', 'delete'),
  'memory.admin.forgetUser': v('Memória de uma pessoa apagada', 'delete'),
  // Agente e ferramentas
  'agent.tool.ok': v('Ferramenta executada', 'build', 'good'),
  'agent.tool.error': v('Ferramenta com erro', 'warning', 'bad'),
  'agent.tool.denied': v('Ferramenta negada', 'lock', 'bad'),
  'agent.tool.pending': v('Ferramenta aguardando aprovação', 'schedule'),
  'agent.tool.cancelled': v('Ferramenta cancelada', 'cancel'),
  'agent.tool.badargs': v('Ferramenta com argumentos inválidos', 'warning', 'bad'),
  'agent.skill': v('Skill usada', 'bolt'),
  // Entrada no painel
  'auth.login.ok': v('Login no painel', 'lock', 'good'),
  'auth.login.fail': v('Tentativa de login recusada', 'lock', 'bad'),
  'auth.logout': v('Saída do painel', 'logout'),
  login: v('Login no painel', 'lock', 'good'), // nome antigo do registro
  logout: v('Saída do painel', 'logout'), // nome antigo do registro
  'auth.discord.request': v('Chave de entrada pedida pelo Discord', 'lock'),
  'auth.discord.request.fail': v('Falha ao enviar a chave pelo Discord', 'lock', 'bad'),
  'auth.discord.verify.ok': v('Entrada pelo Discord', 'lock', 'good'),
  'auth.discord.verify.fail': v('Chave do Discord recusada', 'lock', 'bad'),
  // Alertas e lembretes
  'alert.sent': v('Alerta enviado ao dono', 'notifications'),
  'alert.fail': v('Falha ao enviar alerta', 'warning', 'bad'),
  'alert.adiado': v('Aviso ao dono adiado', 'notifications'),
  'reminder.fire': v('Lembrete enviado', 'alarm'),
  'reminder.drop': v('Lembrete descartado', 'alarm', 'bad'),
  'monitor.cancelado': v('Monitor cancelado', 'cancel'),
  // Segurança (motor de política, aprovações e canal interno)
  'policy.evaluate': v('Permissão conferida', 'lock'),
  'policy.violation': v('Tentativa barrada pela segurança', 'lock', 'bad'),
  'policy.approval_created': v('Aprovação pedida ao dono', 'schedule'),
  'policy.approved': v('Aprovação concedida', 'check_circle', 'good'),
  'policy.rejected': v('Aprovação recusada', 'cancel'),
  'policy.expired': v('Aprovação expirou', 'schedule'),
  'policy.enacted': v('Ação aprovada executada', 'check_circle', 'good'),
  'channel.violation': v('Pedido barrado no canal interno', 'lock', 'bad'),
  'channel.dm_incerta': v('Mensagem privada com entrega incerta', 'warning', 'bad'),
  'ia.rota_privada_bloqueada': v('Rota privada da IA bloqueada', 'lock', 'bad'),
  // Planos
  'plan.created': v('Plano criado', 'schedule'),
  'plan.approved': v('Plano aprovado', 'check_circle', 'good'),
  'plan.rejected': v('Plano recusado', 'cancel'),
  'plan.cancelled': v('Plano cancelado', 'cancel'),
  'plan.interrupted': v('Plano interrompido', 'warning', 'bad'),
  'plan.step': v('Passo de um plano executado', 'build'),
  'plan.panel_blocked': v('Aprovação de plano pelo painel bloqueada', 'lock', 'bad'),
  // Administração pelo painel
  'admin.restart': v('Yui reiniciada pelo painel', 'refresh'),
  'admin.restart.recusado': v('Reinício pedido e recusado pelo supervisor (nada reiniciou)', 'warning', 'bad'),
  'admin.negado': v('Ação do painel negada', 'lock', 'bad'),
  'admin.config.set': v('Ajuste da Yui alterado', 'tune'),
  'admin.config.remove': v('Ajuste da Yui desfeito', 'tune'),
  'admin.confirmacao.pedida': v('Chave de confirmação pedida pela DM', 'lock'),
  'admin.confirmacao.usada': v('Chave de confirmação usada', 'lock', 'good'),
  'admin.tarefas.acao': v('Objetivo ou tarefa pausado, retomado ou cancelado pelo painel', 'tune'),
  'admin.confirmacao.recusada': v('Chave de confirmação recusada', 'lock', 'bad'),
  'admin.confirmacao.falhou': v('Falha ao enviar a chave de confirmação', 'warning', 'bad'),
  'admin.discord.dm': v('Mensagem enviada por DM pelo painel', 'notifications'),
  'admin.discord.dm.fail': v('Falha ao enviar mensagem por DM', 'warning', 'bad'),
  'admin.ai.key.add': v('Chave de IA adicionada', 'key'),
  'admin.ai.key.remove': v('Chave de IA removida', 'key'),
  'admin.ai.enabled': v('Provedor de IA ligado ou desligado', 'tune'),
  'admin.ai.ordem': v('Ordem das IAs alterada', 'tune'),
  'admin.ai.cloudflare': v('Conta do Cloudflare (IA) alterada', 'key'),
  'admin.ai.custom.add': v('Provedor de IA próprio adicionado', 'key'),
  'admin.ai.custom.key': v('Chave do provedor de IA próprio alterada', 'key'),
  'admin.ai.custom.options': v('Opções do provedor de IA próprio alteradas', 'tune'),
  'admin.ai.custom.remove': v('Provedor de IA próprio removido', 'key'),
  'admin.ai.test': v('Provedor de IA testado', 'bolt'),
  'admin.gateway.reset': v('Descansos do Gateway zerados', 'refresh'),
  'admin.ia.rota_privada.verificar': v('Verificação da rota privada da IA pedida', 'lock'),
  'admin.ia.rota_privada.recusado': v('Verificação da rota privada da IA recusada', 'lock', 'bad'),
  'admin.ban.add': v('Bloqueio aplicado', 'lock'),
  'admin.ban.remove': v('Bloqueio removido', 'lock'),
  'admin.automod': v('AutoMod do servidor alterado', 'shield'),
  'admin.guild.tool': v('Função do servidor alterada', 'tune'),
  'admin.guild.tools.reset': v('Funções do servidor restauradas', 'tune'),
  'admin.guild.tos.accept': v('Termos de uso aceitos pelo painel', 'gavel'),
  'admin.guild.tos.revoke': v('Aceite dos termos de uso revogado', 'gavel'),
  'admin.guild.persona': v('Persona de um canal alterada', 'tune'),
  'admin.guild.persona.reset': v('Persona de um canal restaurada', 'tune'),
  'admin.guild.chatter': v('Falas espontâneas alteradas', 'tune'),
  'admin.guild.mentions': v('Resposta a @everyone e @here alterada', 'tune'),
  'admin.guild.channel': v('Canal do servidor alterado', 'tune'),
  'admin.follow.youtube.liveMode': v('Modo do aviso de transmissão alterado', 'tune'),
  'admin.follow.youtube.add': v('Canal do YouTube adicionado', 'hub'),
  'admin.follow.youtube.remove': v('Canal do YouTube removido', 'hub'),
  'admin.follow.twitch.add': v('Streamer da Twitch adicionado', 'hub'),
  'admin.follow.twitch.remove': v('Streamer da Twitch removido', 'hub'),
  'admin.gta.republicar': v('GTA republicado pelo painel', 'refresh'),
  'admin.live.enter': v('Yui entrou na live', 'live_tv'),
  'admin.live.leave': v('Yui saiu da live', 'live_tv'),
  // Live dos amigos, etapa 1 (vínculos): só o código do vínculo, nunca IDs.
  'live_amigos.autorizar': v('Amigo autorizado na live', 'live_tv'),
  'live_amigos.listar': v('Amigos da live listados', 'live_tv'),
  'live_amigos.revogar': v('Amigo da live revogado', 'live_tv'),
  'live_amigos.apagar_meus_dados': v('Amigo da live pediu para apagar os dados', 'delete'),
  'live_amigos.encerramento': v('Vínculo de amigo da live encerrado', 'delete'),
  'live_amigos.limpeza_dm': v('Mensagem com IDs limpa na DM', 'delete'),
  // Etapa 2 (consentimento e perfil): só o código do vínculo e o resultado, nunca o conteúdo do perfil.
  'live_amigos.consentir': v('Amigo da live concordou com os termos', 'live_tv', 'good'),
  'live_amigos.retirar_consentimento': v('Amigo da live retirou o consentimento', 'delete'),
  'live_amigos.ver_perfil': v('Amigo da live viu o próprio perfil', 'live_tv'),
  'live_amigos.mudar_perfil': v('Amigo da live mudou o próprio perfil', 'live_tv'),
  'live_amigos.negado': v('Pedido de amigo da live negado', 'lock', 'bad'),
  // Entrada automática por moderação (plano §13): o registro de canais autorizados e a verificação de moderação; só o código do canal, nunca o ID.
  'live_amigos.canal_registrar': v('Canal registrado na live', 'live_tv', 'good'),
  'live_amigos.canal_listar': v('Canais da live listados', 'live_tv'),
  'live_amigos.canal_mostrar': v('Canal da live consultado', 'live_tv'),
  'live_amigos.canal_revogar': v('Canal da live revogado', 'live_tv'),
  'live_amigos.canal_apagar': v('Canal da live apagado', 'delete'),
  'live_amigos.canal_perfil': v('Perfil do canal da live mudado', 'live_tv'),
  'live_amigos.canal_verificar': v('Canal da live conferido no YouTube', 'live_tv'),
  'live_amigos.canal_moderacao': v('Moderação do canal da live verificada', 'live_tv'),
  'live_amigos.canal_negado': v('Pedido sobre canal da live negado', 'lock', 'bad'),
  'live_amigos.moderacao_fim': v('Verificação de moderação numa live encerrada', 'live_tv'),
  'live_amigos.dono_entrada_auto': v('Yui entrou sozinha na live do dono (ou tentou)', 'live_tv'),
  'live_amigos.resposta_fim': v('Respostas numa live de canal autorizado encerradas', 'live_tv'),
  'live_amigos.acessar_dados':v('Amigo da live viu os próprios dados guardados', 'live_tv'),
  // Revisão da Liz (28/11/2026): os oito eventos de consentimento e exclusão. Só códigos: nunca o texto dos termos, mensagens privadas ou preferências.
  // Os nomes live_amigos.consentir, .retirar_consentimento e .mudar_perfil seguem aqui para ler as linhas antigas da auditoria.
  LIVE_TERMS_VIEWED: v('Amigo da live leu os termos', 'live_tv'),
  LIVE_CONSENT_GRANTED: v('Amigo da live concordou com os termos', 'live_tv', 'good'),
  LIVE_CONSENT_WITHDRAWN: v('Amigo da live retirou o consentimento', 'delete'),
  LIVE_PROFILE_UPDATED: v('Amigo da live mudou o próprio perfil', 'live_tv'),
  LIVE_PROFILE_INVALIDATED: v('Perfil de amigo da live invalidado e apagado', 'delete'),
  LIVE_DATA_DELETION_REQUESTED: v('Exclusão de dados de amigo da live pedida', 'delete'),
  LIVE_DATA_DELETION_COMPLETED: v('Exclusão de dados de amigo da live concluída e verificada', 'delete', 'good'),
  LIVE_PROCESSING_BLOCKED: v('Processamento de amigo da live barrado', 'lock', 'bad'),
  // Etapa 3 (E3.2): o aviso do YouTube de que a live de um amigo começou foi descartado (sem aceite vigente, política ou provedor). Só o código do vínculo e o motivo.
  LIVE_EVENT_DISCARDED: v('Aviso de live de amigo descartado', 'lock', 'bad'),
  'admin.radio': v('Comando do rádio pelo painel', 'radio'),
  'admin.monitor.remove': v('Monitor cancelado pelo painel', 'cancel'),
  'admin.reminder.add': v('Lembrete criado pelo painel', 'alarm'),
  'admin.reminder.remove': v('Lembrete apagado pelo painel', 'alarm'),
  'admin.reminder.snooze': v('Lembrete adiado pelo painel', 'alarm'),
  'admin.morning.send': v('Resumo do dia enviado pelo painel', 'wb_sunny'),
  'admin.continuidade.remove': v('Projeto ou decisão apagado', 'delete'),
  'admin.memoria_v2.corrigir': v('Lembrança corrigida pelo painel', 'psychology'),
  'admin.memoria_v2.apagar': v('Lembrança apagada pelo painel', 'delete'),
  'admin.memoria_v2.conflito': v('Conflito da memória resolvido', 'psychology'),
  'memory.v2.recusa': v('Lembrança recusada (credencial ou dado sensível)', 'shield'),
  'memory.v2.write': v('Lembrança gravada (memória estendida)', 'psychology'),
  'memory.v2.hipotese': v('Hipótese confirmada ou recusada', 'psychology'),
  'memory.v2.conflito': v('Conflito da memória resolvido', 'psychology'),
  'admin.bds.upload': v('Arquivo enviado ao servidor de arquivos', 'folder'),
  'admin.bds.link': v('Link de arquivo gerado', 'folder'),
  'admin.bds.mkdir': v('Pasta criada no servidor de arquivos', 'folder'),
  'admin.bds.rename': v('Item renomeado no servidor de arquivos', 'folder'),
  'admin.bds.delete': v('Item enviado para a lixeira', 'delete'),
  'admin.bds.restore': v('Item restaurado da lixeira', 'folder'),
  'admin.bds.purge': v('Item apagado permanentemente', 'delete', 'bad'),
  'google.reauth.start': v('Reautorização do Google iniciada', 'lock'),
  'google.reauth.ok': v('Google reautorizado', 'lock', 'good'),
  'google.reauth.fail': v('Reautorização do Google não concluída', 'lock', 'bad'),
  // Yui Desktop v1 (aparelho, token, chat e telas)
  'desktop.parear.pedido': v('Pedido de pareamento do Yui Desktop', 'computer'),
  'desktop.parear.entregue': v('Yui Desktop pareado (credencial entregue)', 'computer', 'good'),
  'desktop.parear.freio': v('Pedidos de pareamento freados', 'computer', 'bad'),
  'desktop.token.renovado': v('Credencial do Yui Desktop renovada', 'lock'),
  'desktop.token.reutilizado': v('Credencial do Yui Desktop reutilizada: aparelho revogado', 'lock', 'bad'),
  'desktop.aparelho.revogado': v('Aparelho do Yui Desktop revogado', 'lock', 'bad'),
  'desktop.negado': v('Pedido do Yui Desktop negado', 'lock', 'bad'),
  'desktop.chat': v('Conversa pelo Yui Desktop', 'chat_bubble'),
  'desktop.titulo': v('Título de conversa criado para o Yui Desktop', 'chat_bubble'),
  'celular.acao': v('Ação do celular pedida pelo app (YouTube Music ou Waze)', 'chat_bubble'),
  'desktop.resumo': v('Central do Yui Desktop lida', 'computer'),
  'desktop.aprovacoes': v('Aprovações vistas no Yui Desktop', 'computer'),
  'desktop.aprovacoes.recusar': v('Pedido recusado pelo Yui Desktop', 'computer'),
  'desktop.lembretes.listar': v('Lembretes vistos no Yui Desktop', 'alarm'),
  'desktop.lembretes.criar': v('Lembrete criado pelo Yui Desktop', 'alarm'),
  'desktop.lembretes.apagar': v('Lembrete apagado pelo Yui Desktop', 'delete'),
  'desktop.lembretes.adiar': v('Lembrete adiado pelo Yui Desktop', 'alarm'),
  'desktop.memoria.listar': v('Memória vista no Yui Desktop', 'psychology'),
  'desktop.memoria.apagar': v('Lembrança apagada pelo Yui Desktop', 'delete'),
  'desktop.painel': v('Tela do painel aberta pelo Yui Desktop', 'computer'),
  'desktop.ferramenta_servidor': v('Ferramenta da Yui usada pelo chat do Desktop', 'build'),
  'desktop.conversa': v('Conversa do Desktop ou do celular (listar, abrir, apagar ou compactar)', 'chat_bubble'),
  'desktop.midia.comentario': v('Comentário da Yui sobre uma mídia, pelo Yui Desktop', 'computer'),
  'desktop.audio': v('Áudio enviado do Yui Desktop e transcrito', 'computer'),
  'desktop.pdf': v('PDF aberto no Yui Desktop e lido pela Yui', 'computer'),
  'desktop.documento': v('Documento aberto no Yui Desktop e lido pela Yui', 'computer'),
  'desktop.fala': v('Resposta falada da Yui no Yui Desktop', 'computer'),
  'desktop.estado': v('Indicador de estado ao vivo aberto no Yui Desktop', 'computer'),
  'desktop.modos': v('Modo de trabalho visto ou declarado pelo Yui Desktop', 'computer'),
  'desktop.whatsapp': v('WhatsApp conectado, desconectado ou apagado pelo Yui Desktop', 'chat_bubble'),
  'desktop.lab': v('Propostas do laboratório vistas ou decididas no Yui Desktop', 'build'),
  'desktop.lab.github': v('Acesso do laboratório ao GitHub configurado no Yui Desktop', 'lock'),
  'desktop.lab.copias': v('Cópia de projeto enviada, vista ou removida do laboratório pelo Yui Desktop', 'build'),
  'lab.ciclo': v('Ciclo do laboratório de código (início, recusa ou fim)', 'build'),
  'lab.recusado': v('Ferramenta do laboratório recusada', 'lock', 'bad'),
  'lab.listar': v('Laboratório listou arquivos de um projeto', 'build'),
  'lab.ler': v('Laboratório leu um arquivo de um projeto', 'build'),
  'lab.buscar': v('Laboratório buscou um texto num projeto', 'build'),
  'lab.editar': v('Laboratório editou um arquivo no espaço de teste', 'build'),
  'lab.proposta': v('Laboratório registrou uma proposta de mudança', 'build'),
  'lab.anotar': v('Laboratório anotou uma observação', 'build'),
  'acesso.publico': v('Acesso pela internet (Funnel): pedido recusado ou freado', 'lock', 'bad'),
};

/** Grupos pelo prefixo, para eventos que não estão no dicionário (antigos ou novos): o mais específico primeiro. */
const PREFIXOS: [string, Vista][] = [
  ['auth.discord', v('Entrada pelo Discord', 'lock')],
  ['auth.', v('Entrada no painel', 'lock')],
  ['policy.', v('Verificação de segurança', 'lock')],
  ['reminder.', v('Lembrete', 'alarm')],
  ['plan.', v('Plano', 'schedule')],
  ['live_amigos.', v('Amigos da live', 'live_tv')],
  ['LIVE_', v('Amigos da live', 'live_tv')],
  ['memory.admin', v('Administração de memória', 'psychology')],
  ['memory.', v('Memória da Yui', 'psychology')],
  ['google.', v('Google', 'lock')],
  ['dev.', v('Módulo de código', 'code')],
  ['admin.bds.', v('Servidor de arquivos', 'folder')],
  ['admin.', v('Ajuste feito no painel', 'tune')],
];

/** O tipo cru do começo do nome ("chat", "tool"...) em português, para o que nem o prefixo cobre (antes ficava só na tela do Início). */
const TIPOS: Record<string, string> = {
  chat: 'Conversa', tool: 'Ferramenta', reminder: 'Lembrete', reminders: 'Lembrete', memory: 'Memória da Yui', auth: 'Acesso', admin: 'Painel',
  agent: 'Agente', skill: 'Skill', alert: 'Alerta', dev: 'Código', voice: 'Voz', context: 'Contexto', api: 'App', files: 'Arquivos', bds: 'Arquivos',
};

/** Como um evento da auditoria aparece (Início e Auditoria): nome em português, ícone e tom. Desconhecido: o grupo pelo prefixo, o tipo ou o próprio nome. */
export function describeEvent(event: string): EventView {
  const key = String(event ?? '');
  const exato = Object.prototype.hasOwnProperty.call(EXATOS, key) ? EXATOS[key] : null;
  if (exato) return { ...exato, exato: true };
  for (const [prefix, view] of PREFIXOS) if (key.startsWith(prefix)) return { ...view, exato: false };
  if (!key) return { label: 'Evento', icon: 'history', tone: 'normal', exato: false };
  const tipo = /^[a-z0-9._-]+$/.test(key) ? (TIPOS[key] ?? TIPOS[key.split('.')[0]]) : undefined;
  const label = tipo ?? (/^[a-z0-9._-]+$/.test(key) ? key.charAt(0).toUpperCase() + key.slice(1) : key);
  return { label, icon: 'history', tone: 'normal', exato: false };
}

/** Os eventos que o dicionário conhece (para os testes conferirem a cobertura). */
export const EVENTOS_CONHECIDOS: readonly string[] = Object.freeze(Object.keys(EXATOS));
