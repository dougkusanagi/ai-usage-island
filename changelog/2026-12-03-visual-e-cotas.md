# 2026-12-03 · Estilos visuais e melhorias de cotas

## Adicionado

- **Estilos de superfície no Notch e em Configurações**: seletor **Estilo** (`Sólido`, `Vidro` e `Liquid Glass`) na aba **Ajustes**, persistido em `surfaceStyle` e sincronizado com os temas Claro, Escuro e Sistema.
- **Liquid Glass com WebGL/GLSL**: superfície translúcida com SDF unificada (corpo e orelhas côncavas nas 4 bordas), refração de Fresnel, dispersão cromática RGB sutil nas bordas curvas, reflexo especular dinâmico sob demanda (0% GPU ocioso) e fallback automático para Vidro sem WebGL.
- **Resgate de créditos de redefinição do Claude** (`cedar_ember`) diretamente no painel do notch e suporte a `individualLimit` / `spend` / `zeroSpendCap` na normalização de cotas.

## Alterado

- **Estilo Vidro (`glass`)**: transparência calibrada com `backdrop-filter: blur(...)`, contraste preservado (>= 4.5:1) e orelhas côncavas com máscara radial sem sobreposição na junta.
- **Tela de Configurações e painel do Notch**: layout atualizado com cartões translúcidos coerentes com o estilo escolhido.
- **Antigravity e Codex**: ajustes na normalização de cotas (incluindo fallback mensal nos planos free/go do Codex e filtragem de famílias Gemini no Antigravity).
