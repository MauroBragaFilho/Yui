// Divide as suítes da CI em partes de duração parecida, para o GitHub Actions rodar cada parte numa MÁQUINA separada (.github/workflows/testes.yml).
// Dentro de uma parte continua uma suíte por vez, de propósito: dezenas de testes medem milissegundos e alguns usam uma pasta fixa do %TEMP%, e duas suítes
// na mesma máquina se atrapalhariam. Só contas: não lê disco, não abre processo e não tem rede (o teste é o test:cipartes).

/** Segundos medidos na CI do main em 17/12/2026, só das suítes de 4 s ou mais. Servem para equilibrar as partes: um número velho só deixa uma parte mais longa, nunca tira uma suíte. */
export const PESO_S = Object.freeze({
  'test:researchqueue': 137, 'test:chatturn': 131, 'test:modlist': 67, 'test:operacao': 64, 'test:steamjogo': 64, 'test:entregalembretes': 55,
  'test:llmlimits': 54, 'test:tts-ia': 54, 'test:researchfixesqueue': 50, 'test:separacao': 50, 'test:monitores': 47, 'test:contextnative': 45,
  'test:pesquisa': 45, 'test:context': 44, 'test:vozaudbot': 41, 'test:comentarios': 40, 'test:textinputs': 33, 'test:letras': 30,
  'test:perfisiaprocessos': 24, 'test:pesquisaunidade': 23, 'test:atualizador': 20, 'test:ferramentadesligada': 19, 'test:searchlimits': 16,
  'test:presenca-viva': 15, 'test:cotahora': 14, 'test:longreply': 14, 'test:longreplylimits': 14, 'test:bloqueioexterno': 13, 'test:dbnative': 13,
  'test:gateway': 13, 'test:laboratoriocopia': 12, 'test:chatturnunidade': 11, 'test:falhafechada': 11, 'test:researchentries': 11,
  'test:backupoffsite': 10, 'test:desktopservidor': 10, 'test:ownerlock': 10, 'test:climaintencao': 9, 'test:monitoresunidade': 9,
  'test:research': 9, 'test:scriptcabecalho': 9, 'test:digitando': 8, 'test:llmsafety': 8, 'test:googleautorizar': 7, 'test:ialocalprivada': 7,
  'test:laboratoriociclo': 7, 'test:reinicioprocessos': 7, 'test:searchintent': 7, 'test:channel': 6, 'test:laboratorioseguranca': 6,
  'test:liveamigosetapa2': 6, 'test:retomadapesquisa': 6, 'test:youtubefluxo': 6, 'test:backupwal': 5, 'test:comentariosunidade': 5,
  'test:laboratorio': 5, 'test:laboratoriocopialinks': 5, 'test:perfisiarota': 5, 'test:laboratoriocopiasegredos': 4, 'test:painelservidor': 4,
  'test:researchfixes': 4, 'test:voicerobust': 4,
});

/** As que não estão na tabela (a média medida das suítes curtas foi 0,9 s). */
export const PESO_PADRAO_S = 1;

export const pesoDe = (nome, pesos = PESO_S) => pesos[nome] ?? PESO_PADRAO_S;

/**
 * "2/3" -> { parte: 2, total: 3 }. Qualquer outra coisa lança: uma parte mal escrita que rodasse zero suítes passaria verde sem testar nada.
 */
export function lerParte(texto) {
  const m = /^([1-9]\d?)\/([1-9]\d?)$/.exec(String(texto ?? ''));
  const parte = Number(m?.[1]);
  const total = Number(m?.[2]);
  if (!m || parte > total) throw new Error(`parte inválida: "${texto}" (use --parte=1/3)`);
  return { parte, total };
}

/**
 * Cada suíte vai para a parte mais leve até ali, da mais pesada para a mais leve. Determinístico (a mesma lista dá sempre as mesmas partes, em qualquer máquina) e cada parte sai na
 * ordem da lista original.
 * @returns {string[][]}
 */
export function dividir(suites, total, pesos = PESO_S) {
  const partes = Array.from({ length: total }, () => ({ soma: 0, indices: [] }));
  const ordem = suites.map((nome, i) => ({ i, peso: pesoDe(nome, pesos) })).sort((a, b) => b.peso - a.peso || a.i - b.i);
  for (const { i, peso } of ordem) {
    const leve = partes.reduce((a, b) => (b.soma < a.soma ? b : a));
    leve.soma += peso;
    leve.indices.push(i);
  }
  return partes.map((p) => p.indices.sort((a, b) => a - b).map((i) => suites[i]));
}
