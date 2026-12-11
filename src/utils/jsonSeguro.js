// Leitura e gravação SEGURAS dos arquivos JSON de configuração (server_tools, channel_settings, server_prompts, server_settings, accepted_servers).
//  - gravar: usa o gravador atômico do projeto (temporário + fsync + rename): uma queda de energia no meio nunca deixa o arquivo zerado;
//  - ler: se o JSON estiver estragado, guarda uma cópia do arquivo ruim ("<arquivo>.corrompido-<data>") ANTES de seguir com o valor vazio,
//    para a próxima gravação não apagar o que sobrou.
import fs from 'node:fs';
import { writeJsonAtomic } from '../core/channel/idemPersistente.js';

/** Grava `data` em `file` de forma atômica, com o mesmo formato de antes (indentação de 2 espaços). Lança se não gravar. */
export function gravarJsonSeguro(file, data) {
    writeJsonAtomic(file, data, 2);
}

/** Copia o arquivo ilegível para "<arquivo>.corrompido-<data>". Devolve o caminho da cópia, ou null se não deu. */
export function guardarCopiaCorrompida(file, agora = new Date()) {
    try {
        const copia = `${file}.corrompido-${agora.toISOString().replace(/[:.]/g, '-')}`;
        fs.copyFileSync(file, copia);
        return copia;
    } catch {
        return null;
    }
}

/**
 * Lê um JSON. Arquivo ausente: devolve `vazio` (sem copiar nada). JSON estragado: guarda a cópia e devolve `vazio`.
 * @param {string} file
 * @param {() => any} vazio fábrica do valor vazio ({} ou [])
 */
export function lerJsonComCopia(file, vazio = () => ({}), { log = console.error, rotulo = file } = {}) {
    if (!fs.existsSync(file)) return vazio();
    let texto;
    try {
        texto = fs.readFileSync(file, 'utf8');
    } catch (error) {
        log(`Erro ao ler ${rotulo}:`, error);
        return vazio();
    }
    try {
        return JSON.parse(texto);
    } catch (error) {
        const copia = guardarCopiaCorrompida(file);
        log(`Erro ao carregar ${rotulo} (JSON estragado; cópia guardada em ${copia ?? 'NÃO FOI POSSÍVEL'}):`, error);
        return vazio();
    }
}
