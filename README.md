# ♞ XadrezPro: análise de partidas do chess.com

Página estática que analisa as partidas de **qualquer conta do chess.com** (basta digitar o usuário) com o **Stockfish rodando no navegador**.

## Recursos
- Perfil, ratings e lista de partidas por mês, com filtros de ritmo e resultado
- Revisão lance a lance no estilo chess.com: Brilhante, Ótimo, Melhor, Excelente, Bom, Teoria, Imprecisão, Erro, Oportunidade perdida e Capivarada
- Explicação do treinador, melhor linha, "Tentar novamente" e variantes livres no tabuleiro
- Motor ao vivo com as 3 melhores linhas, barra de avaliação, gráfico de vantagem e precisão por jogador e por fase
- **Estatísticas**: aproveitamento real × esperado pelo rating, performance, sequências, desempenho por horário e dia da semana, por diferença de rating, por duração, como você vence e perde, uso do relógio, primeiro lance, respostas a 1.e4/1.d4, adversários frequentes e evolução da precisão
- **Sala de estudos** (📚 no topo): capítulos com árvore de variantes e comentários, motor ao vivo, exportação PGN, importação de PGN/FEN, botão "📚 Estudar" na revisão de qualquer partida
- **Explorador**: Mestres e Lichess (base de aberturas) e **repertório de qualquer jogador do chess.com** (o que ele joga em cada posição, resultados e partidas que chegaram ali)
- **Análise rápida**: vários Stockfish em paralelo, profundidade adaptativa (aprofunda só posições não decididas), cache de aberturas e avaliações da nuvem do Lichess
- Layout adaptado para celular, com controles fixos no rodapé
- Análise em lote, **Relatório** (aberturas, evolução do rating, onde você erra, dicas de estudo) e **Treinar** (seus erros viram exercícios)
- **Coach IA** opcional: explicações em linguagem natural por qualquer API compatível com OpenAI (padrão: Amazon Ergo via OpenRouter). Para usar, configure a sua chave no ⚙.

## Como publicar (GitHub Pages)
1. Envie todos os arquivos para a raiz do repositório.
2. Vá em **Settings → Pages → Source: Deploy from a branch → `main` / root**.
3. Acesse `https://matheusbruno7.github.io/chess/`.

## Rodar localmente
Os módulos JS não funcionam abrindo o arquivo direto (`file://`). Use um servidor:
```
python -m http.server 8000
```
e abra `http://localhost:8000`.

## Observações
- Os dados vêm da API pública do chess.com. As análises ficam salvas no `localStorage` do navegador.
- Motor: **Stockfish 19 NNUE** (WebAssembly) via CDN. No ⚙ dá para escolher entre o *Lite* (2 MB, padrão) e o *NNUE completo* (99 MB, o mais forte; fica em cache depois do 1º uso). A profundidade vai até 30 na análise da partida e até 30 no motor ao vivo.
- A marcação "Teoria" é uma aproximação, porque não há livro de aberturas embutido.
