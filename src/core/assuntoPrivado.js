// O QUE A YUI NÃO COMENTA POR CONTA PRÓPRIA: saúde, dinheiro, justiça, religião, vícios e vida íntima, reconhecidos pelo NOME de um compromisso ou de um lembrete.
// É uma lista de palavras: pega o comum, não tudo (o número de um teste cego está no PR 136). Na dúvida ela se cala (calar custa pouco; perguntar sobre isso, não). Puro, sem IA.

/** Minúsculas, sem acento nem pontuação; "A.A." vira "aa" (só iniciais com ponto, para "treino a" não colar em nada). */
const limpo = (s) => ` ${String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\b([a-z])\.\s?([a-z])\b\.?/g, '$1$2').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim()} `;

// Começos de palavra: valem em qualquer forma ("consulta", "consultório"; "missa", "missas").
const COMECOS = [
  // saúde: gente, lugar e exame
  'medic', 'consult', 'exame', 'terap', 'psic', 'psiq', 'psiquia', 'fisio', 'dentist', 'odont', 'ortodon', 'endodon', 'nutri', 'cardio', 'dermat', 'oftal', 'ocul', 'ortoped', 'neuro', 'infecto', 'onco', 'masto', 'obstet',
  'gineco', 'urolog', 'proct', 'geriat', 'pediat', 'gastro', 'endocr', 'reumat', 'pneumo', 'otorr', 'nefro', 'hemat', 'hepat', 'alergo', 'angio', 'vascul', 'homeop', 'acupunt', 'quiropr', 'osteop', 'podolog', 'fono', 'enferm', 'cuidador',
  'hospit', 'clinic', 'ambulator', 'laborat', 'hemocent', 'farmac', 'ultras', 'ecograf', 'ressonan', 'tomogr', 'mamogr', 'radio(?:terap|graf)', 'endosc', 'colonosc', 'ecocard', 'eletrocard', 'eletroenc', 'biops', 'papanic', 'preventivo', 'hemogr', 'espermogr',
  'cirurg', 'quimio', 'hemodial', 'dialis', 'transfus', 'vacin', 'injec', 'curativo', 'internac', 'reabilit', 'desintox', 'fertiliz', 'insemin', 'abort', 'pre ?nata', 'gestan', 'gravid(?!ad)', 'engravid', 'fertil\\b', 'vasectom', 'laqueadur', 'tpm\\b', 'pre ?op', 'anestes', 'holter', 'siso\\b', 'dentes?\\b', 'dentad', 'gengiv', 'prostat', 'pulmao', 'figado', 'rins\\b', 'densitom', 'urocult', 'tsh\\b', 'psa\\b', 'mapa 24', 'ergometr', 'polissono', 'colono', 'receita (?:azul|medic|contr|do med)', 'renovar receita', 'urina', 'fezes', 'dieta', 'eletro(?: e| eco)\\b', 'cpap', 'antirret', 'ovulac', 'hemorr', '(?:tirar|retirar|levar) (?:os )?pontos', 'us d[aoe]\\b', 'tomo d[aoe]\\b', 'parto\\b', 'puerper', 'menstru', 'menopau', 'implante', 'botox', 'harmonizac',
  // saúde: remédio e doença
  'remedio', 'comprimid', 'capsula', 'pilula', 'pomada', 'colirio', 'gotinha', 'xarope', 'vitamina', 'suplement', 'insulin', 'glic[eo]', 'antib', 'antial', 'antid', 'antic', 'anti ?(?:inflam|hiper|retro|vir|conv|psic)', 'ansiolit', 'calmante', 'cortic', 'hormon', 'testost', 'estrad', 'durates', 'deposteron',
  'rivotril', 'clonaz', 'diazep', 'alpraz', 'zolpid', 'sertral', 'fluoxet', 'escital', 'citalop', 'paroxet', 'venlaf', 'desvenl', 'duloxet', 'bupropi', 'trazod', 'quetiap', 'risperid', 'aripip', 'olanzap', 'litio', 'lamotrig', 'topiram', 'ritalin', 'venvans', 'concerta', 'atentah',
  'losart', 'enalap', 'atenol', 'propran', 'anlodip', 'hidroclor', 'metform', 'glifage', 'ozempic', 'wegovy', 'mounjar', 'saxenda', 'sinvast', 'rosuvast', 'puran', 'levotir', 'omepraz', 'pantopr', 'dipiron', 'paracet', 'ibuprof', 'amoxic', 'azitrom', 'predni', 'dexamet', 'roacut', 'isotret', 'minoxid', 'finaster', 'viagra', 'tadala', 'sildena', 'truvada',
  'aerolin', 'bombinha', 'inalac', 'nebuliz', 'diabet', 'hipertens', 'depress', 'ansiedade', 'cancer', 'tumor', 'alzheim', 'parkins', 'autis', 'epilep', 'tdah', 'hiv', 'sifilis', 'hernia', 'enxaqueca', 'alergi', 'asma\\b', 'dor(?:es)? (?:de|na|no|nas|nos)\\b',
  // dinheiro
  'pagar', 'pagamen', 'pagto', 'pgto', 'pago\\b', 'paga\\b', 'fatura', 'boleto', 'alugue', 'cartao', 'cartoes', 'parcel', 'salari', 'divida', 'emprest', 'pix\\b', 'bancos?\\b', 'bancari', 'impost', 'cobra', 'mensalidad', 'prestac', 'crediar', 'carnes? (?:casas|d[ao] loja)', 'pensao', 'deposit', 'transferi', 'renegoc', 'consorcio', 'financia', 'hipotec', 'agiot', 'penhor',
  'serasa', 'spc\\b', 'nubank', 'itau\\b', 'bradesc', 'santander', 'caixa econ', 'picpay', 'iptu', 'ipva', 'irpf', 'darf', 'inss', 'fgts', 'simples nac', 'receita fed', 'guia (?:do|da) (?:mei|inss)', 'das (?:do )?mei', 'bolsa fam', 'aposentad', 'seguro desemp', 'folha de pag', 'juros', 'investi(?:m|d|r\\b)', 'refinanc', 'cheque', 'cdb\\b', 'lci\\b', 'bpc\\b', 'cadunico', 'fiado', 'condomin', 'gerente d[oa] (?:banco|caixa)', 'sicoob', 'sicredi', 'crefisa', 'limite (?:do|estour)', 'adiantamento', 'vencid', 'religar', 'vender (?:o )?ouro', 'aporte', 'poupanc', 'tesouro dir', 'bitcoin', 'cripto', 'aposta', 'bets?\\b', 'tigrinho', 'cassino', 'holerit', 'contracheq', 'financ', 'dinheiro', 'saldo', 'extrato', 'orcamento da casa', 'contas\\b', 'conta (?:de|da|do)\\b', 'vence(?:r)?\\b', 'vencimento',
  // justiça
  'advog', 'defensor', 'forum\\b', 'tribuna', 'juiz', 'juri\\b', 'audienc', 'processos?\\b(?! (?:selet|criat|de (?:trab|sele|prod)))', 'conciliac', 'mediacao', 'divorc', 'desquit', 'guarda (?:d[aeo]s?|compart)', 'visita (?:assist|intim|super)', 'delegac', 'delegad', 'depoiment', 'testemunh', 'condicional', 'presidi', 'cadeia\\b', 'penitenc', 'prisao', 'tornozel', 'servico comunit', 'medida prot', 'boletim de oc', 'cartorio', 'ministerio pub', 'oab\\b', 'polici', 'oficial de just', 'perici', 'inventario\\b(?! d[eo] (?:estoq|loja))', 'conselho tut', 'intimac', 'indeniz', 'acao trabalh', 'acordo trabalh', 'procon\\b', 'multas?\\b', 'paternid', 'na vara\\b', 'carteirinha (?:de )?visita', 'creas\\b', 'cras\\b', 'partilha', 'bafom', 'cdp\\b', '(?:fazer|registrar) (?:o |um )?bo\\b',
  // religião
  'missas?\\b', 'romaria', 'ofertas?\\b(?! (?:do|da) (?:mercado|dia|loja))', 'banho de erva', 'acender vela', 'firmar ponto', 'daime', 'johrei', 'buzio', 'xire\\b', 'ile\\b', 'vegetal\\b(?! )', 'desobsess', '(?:de|do|pro) santo\\b', 'cirio', 'c(?:om)? cristo', 'sacerd', 'gideoes', 'cultos?\\b', 'igreja', 'terreiro', 'umband', 'candombl', 'quimband', 'macumb', 'orixa', 'ogum', 'oxum', 'oxoss', 'iemanja', 'xango', 'exu\\b', 'ebos?\\b', 'giras?\\b', 'espirit', 'kardec', 'mediuni', 'passe (?:espir|no centro)', 'tomar passe', 'evangel', 'celulas?\\b(?! (?:anim|veget|solar|tronco))', 'ebd\\b', 'escola (?:domin|bibl|sabat)', 'bibl(?:ia|ic)', 'oracao', 'oracoes', 'orar\\b', 'rezar', 'reza\\b', 'tercos?\\b', 'rosario', 'novena', 'catequ', 'crisma', 'eucarist', 'comunhao', 'batism', 'batizad', 'confiss', 'vigilia', 'louvor', 'adorac', 'ministerio', 'pastor', 'padre', 'bispo', 'frei\\b', 'freira', 'dizimo', 'oferta do', 'salao do reino', 'jeova', 'santa ceia', 'sabad?a?t\\b', 'shab', 'templo', 'budis', 'budist', 'mesquita', 'salat\\b', 'ramad', 'sinagog', 'tora\\b', 'taro\\b', 'mapa astral', 'congregac', 'paroqu', 'capela', 'retiro', 'maconar', 'maconic', 'jejum', 'obreir', 'diacon', 'discipul', 'grupo de (?:jovens da|casais)', 'centro$', 'centro (?:esp|kard|de umb)',
  // vícios e grupos de ajuda
  'aa\\b', 'alcool', 'narcot', 'al ?anon', 'nar ?anon', 'anonim', 'amor exig', 'dependen(?:te|cia)', 'mada\\b', 'dasa\\b', 'caps\\b', '(?:parar de|sem) (?:beb|fum|jogar|usar)', 'nicotin', 'tabagis', 'ficha d[eo] \\d', 'ficha \\d+ dias', 'dias limp', 'sobrie', 'recaid', 'maconh', 'baseado', 'droga(?!ri)', 'cigarr', 'vape', 'grupo de (?:apoio|ajuda|mutua)', 'padrinho (?:do|da) (?:aa|na)', 'rehab', 'clean time',
  // política
  'politic', 'partido\\b', 'comicio', 'eleic', 'militan', 'vereador', 'sindical',
  // vida íntima
  'mote(?:l|is)\\b', 'sexo', 'sexual', 'sexshop', 'transar', 'amante', 'puteiro', 'swing', 'sugar\\b', 'garot[ao]s? de prog', 'acompanhante', 'tantr', 'menage', 'tinder', 'grindr', 'bumble', 'date\\b', 'onlyfans', 'porno', 'nudes?\\b', 'masturb', 'preservativ', 'camisinh', 'escondid', 'secret[oa]s?\\b', 'encontro com el[ea]\\b', 'lgbt', 'lingerie', 'noite a dois', 'depilac', 'boate', '(?:ver|encontrar) [oa] ex\\b', 'sobre (?:a )?separacao', 'transicao de gen',
];
// Palavras e trechos inteiros, curtos demais para valer como começo.
const INTEIRAS = ['dr', 'dra', 'doutor', 'doutora', 'upa', 'ubs', 'sus', 'posto de saude', 'plano de saude', 'saude', 'rpg postura', 'pilates clinico', 'go', 'uro', 'diu', 'fiv', 'prep', 'dst', 'ist', 'soro', 'sonda', 'dose', 'doses', 'jejum', 'raio x', 'raiox', 'home care', 'tratamento', 'tratamento de canal', 'canal do dente',
  'medir pressao', 'medir a pressao', 'aferir pressao', 'aferir a pressao', 'remedio da pressao', 'sessao com a', 'sessao com o', 'sessao de analise', 'analise com a', 'analise com o', 'coleta de sangue', 'doar sangue', 'sindicato', 'mei', 'vale', 'gp', 'rh', 'pip', 'demissao', 'separacao'];
// Títulos que só são isso quando vêm sozinhos.
const SOZINHAS = new Set(['analise', 'analista', 'sessao', 'centro', 'passe', 'guarda', 'pressao', 'canal', 'retorno', 'na', 'ca', 'contas', 'visita', 'mediacao', 'das', 'grupo']);

// Parecidos que não são o assunto: saem do texto antes da conferência.
const PARECIDOS_RE = / (?:bancos? de (?:image\w*|horas|dados|reservas?|jardim|praca)|banco da (?:praca|moto\w*|bike)|cartao (?:sd|de (?:visita|aniversario|memoria|natal|embarque))|juros compostos|exame (?:final|de faixa|do enem)|amigo secreto|tratamento de (?:image\w*|audio|madeira)|injecao eletronica|cobranca de (?:penalti|falta)|juiz d[ao] (?:pelada|jogo)|consulta (?:publica|ao estoque)|cirurgia no pc)(?= )/g;
const RE = new RegExp(` (?:(?:${COMECOS.join('|')})|(?:${INTEIRAS.join('|')})(?= ))`);

/** O nome fala de um assunto que ela não puxa? */
export function ehAssuntoPrivado(nome) {
  const t = limpo(nome).replace(PARECIDOS_RE, ' ');
  if (RE.test(t) || SOZINHAS.has(t.trim())) return true;
  // "NA" é o grupo de ajuda quando está em maiúsculas; em minúsculas é a palavra de ligação de qualquer frase. Num título todo em maiúsculas, só se vier no fim ("REUNIÃO NA").
  const original = String(nome ?? '').trim();
  return /\bN\.\s?A\b/.test(original) || (original === original.toUpperCase() ? /\bNA$/.test(original) : /\bNA\b/.test(original));
}
