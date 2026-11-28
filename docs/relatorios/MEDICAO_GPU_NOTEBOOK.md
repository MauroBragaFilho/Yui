# Medição das placas de vídeo do notebook (ASUS X450LD)

Data: 18/11/2026. Pedido do Braga: "mede no que pode ser utilizado a 820M, onde recomenda usar ela, devido à VRAM" e "testa tudo que for viável e até inviável o uso nessa placa" (Whisper e TTS incluídos).

Tudo rodou **no próprio notebook**, pelo SSH, em `C:\medicao-gpu`, com prioridade abaixo do normal. A Yui não foi tocada.

O SSH roda na **sessão 0**, o mesmo ambiente da tarefa `YuiBot` (conta SISTEMA, sessão 0). Por isso o que funcionou aqui também funciona dentro da Yui.

## 1. A máquina

| Item | Valor |
|---|---|
| CPU | Intel Core i7-4500U (2 núcleos / 4 threads, 1,8–3,0 GHz, AVX2) |
| RAM | 4 GB (1,8 GB livres durante o teste, com a Yui rodando) |
| Disco | HDD HGST 500 GB (mecânico), 422 GB livres |
| Sistema | Windows 10 Home 22H2 (19045) |
| Python | 3.12 instalado (usado só num ambiente temporário de teste) |

| Placa | O que é |
|---|---|
| **GeForce 820M** | Fermi (GF117), compute capability **2.1**, 2 SMs = 96 núcleos a 1250 MHz, **2 GB DDR3 de 64 bits** (14,4 GB/s teóricos). Driver 388.57, o último para Fermi, com **CUDA 9.1**. WDDM 2.3, D3D12 nível 11_0, OpenCL 1.1. Sem saída de vídeo (Optimus). |
| **Intel HD 4400** | 20 EUs a 1100 MHz, memória compartilhada com a CPU. Driver 20.19.15.4531, WDDM 2.0, D3D12 nível 11_1, OpenCL 1.2, **Quick Sync**. Sem Vulkan. |

## 2. Poder de cálculo bruto (medido)

| Medida | CPU | Intel HD 4400 | GeForce 820M |
|---|---|---|---|
| Cálculo FP32 (FMA) | 117–127 GFLOPS (numpy, multiplicação de matrizes); 171 GFLOPS em OpenCL | **318 GFLOPS** (OpenCL) | **248 GFLOPS** (CUDA, kernel PTX próprio) / **266 GFLOPS** (OpenCL) |
| Memória | 10,2 GB/s | 9,6 GB/s (é a RAM do sistema, dividida com a CPU) | **13,0–13,2 GB/s** (VRAM própria) |
| RAM → placa | — | 3,9 GB/s | **1,3 GB/s** (PCIe lento) |
| DirectML (matriz 2048×2048) | 98 GFLOPS (CPU do ONNX Runtime) | 104 GFLOPS | **12,7 GFLOPS** (Fermi não é suportada oficialmente; roda, mas fica 8× mais lenta que a CPU) |
| VRAM utilizável | — | — | ~1,7 GB livres |

**Leitura dos números:** em conta pura, a 820M rende cerca de 2× a CPU, e ela realmente funciona: CUDA pelo driver e OpenCL 1.1, ambos dentro da sessão 0. O problema é o software. Tudo o que é moderno exige CUDA ≥ 11 (driver ≥ 452) e compute capability ≥ 3.5/5.0:

- PyTorch;
- o whisper.cpp com CUDA;
- o CTranslate2 (faster-whisper);
- o ONNX Runtime com CUDA;
- o NVENC/NVDEC do ffmpeg.

A 820M fica de fora de todos. O único caminho que sobra é software antigo em OpenCL. Além disso, o PCIe de 1,3 GB/s faz o envio de dados para a placa custar mais do que a conta, a não ser em tarefas grandes.

## 3. Vídeo (o `compressVideo` da Yui)

Teste: 30 s de vídeo 720p reduzidos para 480p, do jeito que a Yui faz hoje.

| Codificador | Tempo | Velocidade | CPU gasta | Tamanho | Qualidade (SSIM) |
|---|---|---|---|---|---|
| libx264, 1 thread (**atual**) | 11,5 s | 3,3× | 13,3 s | 1220 KB | 0,9878 |
| libx264, 4 threads | 8,3 s | 4,9× | 18,7 s | 1221 KB | 0,9878 |
| **h264_qsv (Quick Sync, Intel)** | **6,4 s** | **6,8×** | **8,1 s** | 1736 KB | 0,9878 |
| h264_mf (Media Foundation do Windows) | 5,3 s | 8,7× | 11,5 s | 3258 KB (900 kbit/s) | 0,9829 |
| h264_nvenc (820M) | falha: a Fermi não tem NVENC, e o driver é antigo demais para o ffmpeg | | | | |

Leitura (decodificação) do mesmo vídeo:

| Método | Velocidade |
|---|---|
| CPU | **37,5×** |
| D3D11VA na Intel | 11,2× |
| D3D11VA na 820M | 9,4× |
| DXVA2 | falha na sessão 0 |
| QSV | falha (sessão MFX) |
| CUDA/CUVID | falha (driver antigo) |

Ler vídeo pela placa sai **mais lento** que pela CPU.

## 4. TTS sem baixar nada (vozes do Windows)

| Voz | 21,7 s de fala gerados em | CPU |
|---|---|---|
| SAPI "Maria Desktop" | 0,91 s (0,04× do tempo do áudio) | 0,14 s |
| OneCore "Maria" | 0,34 s (0,016×) | ~0 |
| OneCore "Daniel" | 0,32 s (0,016×) | ~0 |

As vozes do Windows são praticamente de graça em CPU, mas soam robóticas. A Yui já tem o provedor SAPI (`src/services/tts/providers/sapi.js`) como reserva do Edge.

## 5. Whisper e TTS neural (18/11/2026, autorizado pelo Braga)

O Braga autorizou os downloads ("Autorizo tudo"). Tudo rodou no notebook, em `C:\medicao-gpu`:
- prioridade abaixo do normal;
- cada teste só começava se sobrasse RAM física para a Yui (o mais pesado pedia 1,2 GB livres);
- a Yui não foi afetada: as tarefas `YuiBot` e `YuiWebApp` seguiram rodando, sem reinício (no ar havia 4,5 h no fim), e o `/v1/health` deu ok.

**Downloads (~1,5 GB):**
- whisper.cpp: os binários atuais com o hash conferido; os da versão 1.6, que não têm hash publicado;
- os modelos `ggml-base` e `ggml-small`, com o hash conferido;
- o encoder ONNX do Whisper base, com o hash conferido;
- os modelos do faster-whisper (Hugging Face);
- a voz do Piper `pt_BR-faber-medium`;
- o Kokoro v1.0 (fp32 e int8) e as vozes dele;
- os pacotes do pip `piper-tts` 1.8.0, `kokoro-onnx` 0.6.1, `espeakng-loader` 0.2.4 e `phonemizer-fork` 3.3.2. Os dois primeiros foram instalados sem as dependências, para não trazer o `onnxruntime` de CPU por cima do `onnxruntime-directml`.

**No fim, a pasta `C:\medicao-gpu` e o cache do pip (criado só por estes testes) foram apagados:** 3,45 GB liberados, nada ficou no notebook.

### 5.1 Whisper (voz → texto)

Áudio: 34,4 s de fala em pt-BR (voz Maria do Windows, 16 kHz), com nome próprio e palavras do dia a dia. O tempo conta só a transcrição. O "acerto" compara palavra por palavra com o texto original. Na segunda rodada (faster-whisper), o acerto não foi calculado: o começo do texto saiu igual ao do whisper.cpp, menos no `tiny`, que errou palavras ("Iwi", "A manhã de manhã").

| Motor | Onde | Tempo | × o áudio | RAM de pico | Acerto |
|---|---|---|---|---|---|
| **faster-whisper base int8** | CPU | **4,6 s** | **0,13** | **330 MB** | (texto igual ao do whisper.cpp) |
| faster-whisper tiny int8 | CPU | 3,5 s | 0,10 | 234 MB | erra palavras |
| faster-whisper base float32 | CPU | 6,9 s | 0,20 | 644 MB | (igual) |
| faster-whisper small int8 | CPU | 15,2 s | 0,44 | 707 MB | (igual) |
| whisper.cpp atual, base | CPU | 15,9 s | 0,46 | 255 MB | 99% |
| whisper.cpp atual, base + OpenBLAS | CPU | 9,8 s | 0,28 | 258 MB | 99% |
| whisper.cpp atual, small | CPU | 25,6 s | 0,74 | 649 MB | 99% |
| whisper.cpp 1.6, base | CPU | 10,4 s | 0,30 | 385 MB | 99% |
| whisper.cpp 1.6 + CLBlast (OpenCL), base | Intel HD 4400 | 9,8 a 12,2 s | 0,28 a 0,35 | ~460 MB | 99% |
| whisper.cpp 1.6 + CLBlast (OpenCL), small | Intel HD 4400 | 28,4 s | 0,82 | 1036 MB | 99% |
| whisper.cpp 1.6 + CLBlast (OpenCL), base | GeForce 820M | 11,5 a 14,9 s | 0,33 a 0,43 | — | texto certo |
| whisper.cpp com CUDA 11.8 | GeForce 820M | — | — | — | **a placa nem aparece** (o driver da Fermi vai só até o CUDA 9.1): roda na CPU |
| faster-whisper com CUDA | GeForce 820M | — | — | — | **falha**: "CUDA driver version is insufficient" |
| encoder ONNX do Whisper base | CPU | 1,0 s por 30 s de áudio | — | 464 MB | — |
| encoder ONNX em DirectML | Intel e 820M | — | — | — | **falha nas duas**: a soma `Add` do modelo dá "erro não especificado" (0x80004005) no DirectML |

Observações:
- **OpenCL na Intel é instável:** em 5 tentativas, 3 deram certo, 1 falhou e 1 travou dentro do CLBlast (acesso inválido de memória). Quando funciona, empata com a CPU usando OpenBLAS.
- **OpenCL na 820M funciona, mas é mais lento que a CPU.**
- **Seleção da placa:** a variável `GGML_OPENCL_PLATFORM=NVIDIA` foi ignorada no 1.6. A seleção só funcionou com o nome inteiro (`NVIDIA CUDA`) ou o número da plataforma (`1`).

**Conclusão:** o Whisper roda bem **na CPU** do notebook. O faster-whisper base int8 transcreve 34 s de fala em 4,6 s com 330 MB. Nenhuma das duas placas ajuda: na 820M é mais lento, na Intel empata e é instável, e CUDA e DirectML não funcionam.

### 5.2 TTS neural (texto → voz)

Texto: o mesmo, ~21 s de fala. O tempo é o da síntese, com o modelo já carregado e aquecido.

| Voz | Onde | Síntese | × o áudio | RAM de pico | Carga do modelo |
|---|---|---|---|---|---|
| **Piper pt_BR faber medium** | CPU | **2,3 s** para 21,6 s | **0,11** | **299 MB** | 3,4 s |
| Kokoro v1.0 fp32 (voz `pf_dora`) | CPU | 19,0 s para 20,8 s | 0,91 | 831 MB | 2,8 s |
| Kokoro v1.0 int8 | CPU | 42,5 s para 20,8 s | 2,05 | 656 MB | 7,4 s |
| Piper e Kokoro em DirectML | Intel e 820M | — | — | — | **falham nas duas** placas |
| Voz do Windows "Maria" (§4, para comparar) | CPU | 0,9 s para 21,7 s | 0,04 | — | — |

O int8 do Kokoro sai **mais lento** que o fp32 neste processador (Haswell, sem as instruções que aceleram int8).

**Conclusão:**
- **Piper:** a voz offline viável. Fala ~10× mais rápido que o tempo real, com 300 MB.
- **Kokoro:** fica perto do tempo real e usa 830 MB, que é metade da RAM livre do notebook. Só serve para áudio gerado com antecedência, não para fala ao vivo.
- **Placas:** não ajudam no TTS.

As amostras (`fala.wav` da voz Maria, `piper_CPU.wav`, `kokoro_fp32_CPU.wav` e `kokoro_int8_CPU.wav`) foram mandadas ao Braga para ele comparar a qualidade.

## 6. Recomendação

- **GeForce 820M:** **não usar**, agora confirmado em tudo:
  - nenhum modelo de voz roda melhor nela;
  - CUDA e DirectML não funcionam com modelos de verdade;
  - o OpenCL antigo roda o Whisper, mas mais devagar que a CPU;
  - no vídeo, ela não codifica (sem NVENC) e lê mais devagar que a CPU;
  - como o Optimus a deixa desligada quando ninguém a usa, deixá-la quieta não custa nada.
- **Intel HD 4400 (Quick Sync):** continua sendo o único ganho real, e só no vídeo. Usar `h264_qsv` no `compressVideo`, com o libx264 de reserva, deixa a compressão ~1,8× mais rápida e gasta ~40% menos CPU. Falta ajustar a qualidade: com `-global_quality 28` o arquivo saiu 42% maior, e o limite de envio do Discord importa. A Liz pediu uma comparação de arquivos equivalentes antes (§7), e só entra com o OK do Braga.
- **Whisper (voz → texto) local:** viável **na CPU**, com o faster-whisper base int8 (34 s de fala em 4,6 s, 330 MB). Se um dia a Yui transcrever a voz da call no próprio notebook em vez da nuvem, este é o caminho. É decisão para depois: o foco agora é a arquitetura, e a voz local estava adiada.
- **TTS local:** o **Piper** é a reserva offline realista para o Edge, melhor que a voz robótica do Windows (o Braga avalia ouvindo as amostras). O Kokoro soa mais natural, mas é pesado demais para fala ao vivo neste notebook.

## 7. Revisão da Liz (18/11/2026)

- **Diagnóstico aprovado:** não vale investir na 820M para IA.
- **Quick Sync:** continuar investigando, mas **sem virar padrão** ainda. Antes, comparar arquivos equivalentes: mesma resolução, codec, qualidade e parâmetros de compressão.
- **Whisper e TTS neural:** para ela, podem ficar para depois. Não vê motivo para ~2 GB de downloads e dependências novas antes de terminar a arquitetura principal. **A decisão é do Braga**, que tinha pedido para testar tudo.
