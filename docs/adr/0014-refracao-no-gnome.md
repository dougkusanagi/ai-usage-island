# 0014. Refração do fundo no GNOME com Wayland

- Status: Aceito
- Data: 2026-12-12

## Contexto

O WebGL do Electron precisa dos pixels atrás da janela para refratar o fundo real. No Wayland, o auxiliar do GNOME já conhece a posição efetiva do notch.

## Decisão

O AI Notch Helper pede autorização por janela e verifica se o processo conectado pelo socket local é dono dela. O compositor define o recorte pela geometria da janela, exclui o notch durante a pintura e reduz a textura para até 220 px no maior eixo. O app recebe o PNG em memória e usa o mesmo shader do Windows.

## Alternativas e consequências

Capturar o monitor inteiro pelo portal exporia uma área maior. Manter somente a lente local impediria a refração do fundo real. A escolha exige a extensão atualizada e uma autorização nova quando a janela é recriada. A lente local segue disponível quando a leitura falha.
