# Arquitetura

O app de desktop usa o Electron para consultar cotas, posicionar o notch e gerenciar preferências. A extensão GNOME de cotas funciona de forma independente.

```mermaid
flowchart LR
  Servicos[Serviços de cotas] --> Principal[Processo principal do Electron]
  Ajustes[Configurações] <--> Principal
  Principal --> Notch[Janela do notch por monitor]
  Notch -->|Tamanho da lente| Principal
  Principal -->|Recorte validado| Auxiliar[Backdrop.exe no Windows]
  Windows[Fundo atrás do notch] -->|Leitura opcional| Auxiliar
  Auxiliar -->|Pixels em memória| Principal
  Principal -->|Textura local| Notch
  GNOME -->|Recorte autorizado via socket local| Principal
  Principal -->|Posição no Linux| GNOME[Extensão auxiliar do GNOME]
```

## Componentes

- O processo principal controla as janelas, as consultas e a permissão para ler a área atrás do notch.
- Cada janela do notch mantém os indicadores e textos sobre a lente WebGL. Os ajustes usam a mesma lente sobre um fundo próprio.
- No Windows, o auxiliar recebe o identificador de uma janela e usa a posição atual dela em pixels físicos. Ele fecha quando o recurso é desligado ou o processo principal encerra a comunicação.

## Decisões

Veja as decisões de refração no [Windows](adr/0013-refracao-local-no-windows.md) e no [GNOME](adr/0014-refracao-no-gnome.md).
