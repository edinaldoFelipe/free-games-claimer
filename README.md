# Radar de Jogos Grátis

Extensão para Google Chrome que **procura jogos grátis** em várias lojas e mostra tudo numa lista. Você decide o que fazer com cada jogo:

- **Resgatar**: abre a página do jogo na loja, onde você mesmo clica em "Obter".
- **Já adquiri**: tira o jogo da lista e guarda no histórico de adquiridos.
- **Ignorar**: esconde o jogo (dá para desfazer na aba "Ignorados").

A extensão **não faz login nem resgata nada sozinha** e não pede nenhuma senha. Ela só lê listas públicas de promoções. Por isso não viola os termos de uso das lojas nem coloca sua conta em risco.

## O que ela encontra

| Fonte | O que traz |
|---|---|
| [GamerPower](https://www.gamerpower.com) | Agregador: Epic, Steam, GOG, itch.io, IndieGala, STOVE, Ubisoft, Prime Gaming, consoles e celular |
| Epic Games (API pública da loja) | Jogos grátis da semana com data exata de término, e os **próximos** jogos (aba "Em breve") |
| Steam (busca da loja) | Jogos com 100% de desconto (e DLCs, se você ativar) |
| GOG (catálogo da loja) | Jogos com 100% de desconto |

Quando o mesmo jogo aparece em mais de uma fonte, ele é mostrado uma vez só.

**Big off:** aba à parte com jogos **caros ou populares com 90% ou mais de desconto** (não são grátis). Vêm da busca da Steam (os mais relevantes da loja) e da lista "em alta" da GOG, e só entram jogos com preço normal a partir de R$ 40 ou com muitas análises. Dá para desligar em ⚙ → Preferências.

Outras funções:
- Busca automática a cada 3 horas (ajustável de 1 a 24 h).
- Número de jogos pendentes no ícone da extensão.
- Notificação quando surge um jogo novo.
- Selo **NOVO** nos jogos que apareceram nas últimas 48 h e aviso em vermelho quando a promoção termina em menos de 48 h.
- Filtro por nome e por loja, e escolha das lojas que interessam.
- Opção de incluir DLCs, pacotes e itens de jogo (desligada por padrão).
- Backup do histórico (adquiridos e ignorados) num arquivo JSON.

## Instalar no Chrome

Não é preciso publicar na Chrome Web Store. Instalada em **modo de desenvolvedor**, a extensão funciona completa: busca automática, notificações, contador no ícone e histórico.

1. Baixe o projeto para o seu computador (`git clone` ou o botão **Code → Download ZIP** do GitHub, depois descompacte).
2. No Chrome, abra o endereço `chrome://extensions`.
3. Ative **Modo do desenvolvedor**, no canto superior direito.
4. Clique em **Carregar sem compactação** (*Load unpacked*).
5. Selecione a pasta **`radar-extension`** (a pasta que contém o `manifest.json`, não a raiz do projeto).
6. Clique no ícone de quebra-cabeça da barra do Chrome e no alfinete ao lado de **Radar de Jogos Grátis** para fixar o ícone.
7. Clique no ícone do radar. A primeira busca começa sozinha logo após a instalação.

**Notificações no macOS:** se elas não aparecerem, abra *Ajustes do Sistema → Notificações → Google Chrome* e permita notificações.

### Como atualizar

Depois de baixar uma versão nova dos arquivos (`git pull` ou um novo ZIP), abra `chrome://extensions` e clique no botão **↻ (recarregar)** do card da extensão. O histórico é mantido.

### Diferenças em relação a uma extensão publicada

- **Funciona igual:** todas as funções estão disponíveis.
- **Sem atualização automática:** para atualizar, você recarrega a extensão manualmente, como explicado acima.
- **Não apague nem mova a pasta `radar-extension`:** o Chrome lê os arquivos direto dela. Se a pasta sumir, a extensão para de funcionar.
- **Avisos do Chrome:** às vezes o Chrome mostra um aviso sobre extensões em modo de desenvolvedor. Basta fechar o aviso.
- **Remover a extensão apaga o histórico.** Antes de remover, use **⚙ → Backup → Exportar**. Para restaurar, use **Importar**.

## Privacidade

- Nenhum dado pessoal sai do seu computador. A extensão só consulta (sem cookies) as lojas e fontes que você ativou e carrega as capas dos jogos dos servidores de imagem delas.
- O histórico e as configurações ficam no armazenamento local do Chrome (`chrome.storage.local`).
- Permissões pedidas: `storage` (guardar a lista), `alarms` (busca periódica), `notifications` (avisos) e acesso aos endereços das quatro fontes e do itch.io, usado por uma seção opcional que vem desligada.
- A trava dessa seção é só visual: os dados dela ficam sem criptografia no perfil do Chrome.

## Estrutura

```
radar-extension/
├── manifest.json      configuração da extensão (Manifest V3)
├── background.js      service worker: alarmes, contador e notificações
├── popup.html/.css/.js  interface (lista, abas, configurações)
├── src/sources.js     fontes de dados (GamerPower, Epic, Steam, GOG)
├── src/storage.js     marcações, configurações e backup
├── src/radar.js       busca, detecção de jogos novos e contador
└── icons/
```

Não há etapa de build nem dependências npm: os arquivos são carregados direto pelo Chrome.

Testes dos leitores de fontes e do backup: `node --test` (Node 24, sem instalar nada).

## Créditos e licença

Este projeto é um fork do [free-games-claimer](https://github.com/vogler/free-games-claimer), de Ralf Vogler, reescrito para funcionar apenas como radar (sem automação de login ou resgate). Ele continua sob a licença [AGPL-3.0](LICENSE).

Dados de promoções fornecidos por [GamerPower.com](https://www.gamerpower.com).
