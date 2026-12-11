// Comparação de placas de vídeo para "roda no meu PC?". Tabela PEQUENA de desempenho relativo (GTX 1060 6 GB = 100), só das placas comuns.
// Os números são aproximados e servem para ORDENAR de modo conservador; placa fora da tabela vira "não consegui comparar" (nunca "atende" nem "problema").

const TABELA = {
    // NVIDIA (família "nv")
    'nv gt 730': 10, 'nv gt 740': 14, 'nv gt 1030': 35,
    'nv gts 450': 14, 'nv gtx 460': 20, 'nv gtx 550 ti': 18, 'nv gtx 560': 24, 'nv gtx 560 ti': 28, 'nv gtx 570': 34, 'nv gtx 580': 38,
    'nv gtx 650': 20, 'nv gtx 650 ti': 28, 'nv gtx 660': 40, 'nv gtx 660 ti': 46, 'nv gtx 670': 54, 'nv gtx 680': 60,
    'nv gtx 760': 52, 'nv gtx 770': 66, 'nv gtx 780': 80, 'nv gtx 780 ti': 95, 'nv gtx 950': 46, 'nv gtx 980 ti': 135,
    'nv gtx 1070 ti': 155, 'nv gtx 1080 ti': 215, 'nv gtx 1650 super': 105,
    'nv gtx 750': 30, 'nv gtx 750 ti': 38, 'nv gtx 960': 55, 'nv gtx 970': 85, 'nv gtx 980': 105,
    'nv gtx 1050': 50, 'nv gtx 1050 ti': 62, 'nv gtx 1060': 100, 'nv gtx 1070': 135, 'nv gtx 1080': 170,
    'nv gtx 1650': 80, 'nv gtx 1660': 115, 'nv gtx 1660 super': 130, 'nv gtx 1660 ti': 135,
    'nv rtx 2060': 150, 'nv rtx 2060 super': 175, 'nv rtx 2070': 175, 'nv rtx 2070 super': 200, 'nv rtx 2080': 215, 'nv rtx 2080 super': 225, 'nv rtx 2080 ti': 270,
    'nv rtx 3050': 125, 'nv rtx 3060': 170, 'nv rtx 3060 ti': 235, 'nv rtx 3070': 275, 'nv rtx 3070 ti': 300, 'nv rtx 3080': 360, 'nv rtx 3080 ti': 410, 'nv rtx 3090': 430,
    'nv rtx 4050': 185, 'nv rtx 4060': 230, 'nv rtx 4060 ti': 285, 'nv rtx 4070': 330, 'nv rtx 4070 super': 385, 'nv rtx 4070 ti': 395, 'nv rtx 4080': 520, 'nv rtx 4090': 700,
    'nv rtx 5060': 270, 'nv rtx 5060 ti': 330, 'nv rtx 5070': 390, 'nv rtx 5070 ti': 480, 'nv rtx 5080': 570, 'nv rtx 5090': 800,
    // AMD (família "amd")
    'amd hd 7750': 16, 'amd hd 7770': 22, 'amd hd 7850': 36, 'amd hd 7870': 44, 'amd hd 7950': 50, 'amd hd 7970': 60,
    'amd r7 250': 14, 'amd r7 260 x': 28, 'amd r7 360': 28, 'amd r7 370': 38, 'amd r9 270': 42, 'amd r9 270 x': 46, 'amd r9 280': 52, 'amd r9 280 x': 62, 'amd r9 285': 60,
    'amd r9 290': 85, 'amd r9 290 x': 92, 'amd r9 380': 64, 'amd r9 380 x': 70, 'amd r9 390': 92, 'amd r9 390 x': 98,
    'amd rx 460': 40, 'amd rx 470': 75, 'amd rx 480': 95, 'amd rx 550': 40, 'amd rx 560': 55, 'amd rx 570': 90, 'amd rx 580': 105, 'amd rx 590': 115,
    'amd rx 5500': 100, 'amd rx 5500 xt': 100, 'amd rx 5600': 150, 'amd rx 5600 xt': 150, 'amd rx 5700': 180, 'amd rx 5700 xt': 200,
    'amd rx 6400': 75, 'amd rx 6500': 85, 'amd rx 6500 xt': 85, 'amd rx 6600': 190, 'amd rx 6600 xt': 215, 'amd rx 6700': 240, 'amd rx 6700 xt': 265,
    'amd rx 6800': 325, 'amd rx 6800 xt': 375, 'amd rx 6900': 410, 'amd rx 6900 xt': 410,
    'amd rx 7600': 215, 'amd rx 7700': 320, 'amd rx 7700 xt': 320, 'amd rx 7800': 370, 'amd rx 7800 xt': 370, 'amd rx 7900': 420, 'amd rx 7900 xt': 470, 'amd rx 7900 xtx': 540,
};

const SUFIXOS = ['ti super', 'super', 'ti', 'xtx', 'xt', 'x', 'gre'];
const FAMILIA_AMD = /^(?:rx|hd|r7|r9)$/;
const RE_GPU = /\b(gt|gts|gtx|rtx|rx|hd|r7|r9)\s*-?\s*(\d{3,4})\s*(ti\s+super|super|ti|xtx|xt|x|gre)?\b/gi;

/** Extrai as placas citadas num texto: [{ marca: 'nv'|'amd', chave, rotulo, notebook }]. Placa que não for GT/GTX/RTX/RX é ignorada. */
export function extrairPlacas(texto) {
    const s = String(texto ?? '');
    const notebook = /\b(laptop|mobile|max-?q|notebook)\b/i.test(s);
    const out = [];
    for (const m of s.matchAll(RE_GPU)) {
        const fam = m[1].toLowerCase();
        const marca = FAMILIA_AMD.test(fam) ? 'amd' : 'nv';
        const suf = m[3] ? m[3].toLowerCase().replace(/\s+/g, ' ') : '';
        if (suf && !SUFIXOS.includes(suf)) continue;
        const chave = `${marca} ${fam} ${m[2]}${suf ? ` ${suf}` : ''}`;
        out.push({ marca, chave, rotulo: `${m[1].toUpperCase()} ${m[2]}${suf ? ` ${suf.toUpperCase()}` : ''}`, notebook });
    }
    return out;
}

export function pontuacaoDaPlaca(placa) {
    return placa && Object.hasOwn(TABELA, placa.chave) ? TABELA[placa.chave] : null;
}

/**
 * Compara a placa do usuário com o requisito (texto livre, ex.: "NVIDIA GTX 1060 / AMD RX 580").
 * @returns {{ resultado: 'acima'|'abaixo'|'desconhecido', aviso: string[], detalhe: string }}
 *  - acima: igual ou melhor que o mínimo; abaixo: pior que o mínimo; desconhecido: não deu para comparar (não é "atende" nem "problema").
 * Marca igual à do usuário: basta atender UMA das placas dessa marca (a menor serve de régua). Marca diferente: vale a menor entre todas.
 */
export function compararPlacas(gpuDoUsuario, requisito) {
    const aviso = [];
    const usuario = extrairPlacas(gpuDoUsuario)[0] ?? null;
    const requeridas = extrairPlacas(requisito);
    if (usuario?.notebook || requeridas.some((r) => r.notebook)) {
        aviso.push('Placa de notebook (Laptop/Mobile/Max-Q) costuma render menos que a de mesmo nome no desktop; confira.');
    }
    const naoComparou = { resultado: 'desconhecido', aviso, detalhe: `não consegui comparar "${gpuDoUsuario}" com "${requisito}", confira` };
    const notaUsuario = pontuacaoDaPlaca(usuario);
    if (notaUsuario === null) return naoComparou;
    const conhecidas = requeridas.map((r) => ({ r, nota: pontuacaoDaPlaca(r) })).filter((x) => x.nota !== null);
    if (conhecidas.length === 0) return naoComparou;
    const mesmaMarca = conhecidas.filter((x) => x.r.marca === usuario.marca);
    const base = mesmaMarca.length > 0 ? mesmaMarca : conhecidas;
    const minimo = Math.min(...base.map((x) => x.nota));
    return { resultado: notaUsuario >= minimo ? 'acima' : 'abaixo', aviso, detalhe: '' };
}
