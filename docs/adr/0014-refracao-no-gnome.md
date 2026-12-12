# 0014. Refra??o do fundo no GNOME com Wayland

- Status: Aceito
- Data: 2026-12-12

## Contexto

O WebGL do Electron precisa dos pixels atr?s da janela para refratar o fundo real. No Wayland, o auxiliar do GNOME j? conhece a posi??o efetiva do notch.

## Decis?o

O AI Notch Helper pede autoriza??o por janela e verifica se o processo conectado pelo socket local ? dono dela. O compositor define o recorte pela geometria da janela, exclui o notch durante a pintura e reduz a textura para at? 220 px no maior eixo. O app recebe o PNG em mem?ria e usa o mesmo shader do Windows.

## Alternativas e consequ?ncias

Capturar o monitor inteiro pelo portal exporia uma ?rea maior. Manter somente a lente local impediria a refra??o do fundo real. A escolha exige a extens?o atualizada e uma autoriza??o nova quando a janela ? recriada. A lente local segue dispon?vel quando a leitura falha.
