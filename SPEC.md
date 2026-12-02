# CINEFLIX - Plataforma de Streaming

## 1. Conceito & Visão

CINEFLIX é uma plataforma de streaming premium em português brasileiro, inspirada nas melhores experiências de Netflix e Prime Video. A interface escura e elegante proporciona imersão total, com reprodução direta de filmes, séries, animes e desenhos animados legendados ou dublados em PT-BR.

## 2. Design Language

### Estética
- **Referência**: Netflix meets Prime Video - escuro, cinematográfico, premium
- **Atmosfera**: Sofisticada e imersiva, com vermelho como cor de destaque

### Paleta de Cores
- **Primary**: #DC2626 (Vermelho)
- **Secondary**: #18181B (Zinc 900)
- **Background**: #09090B (Zinc 950)
- **Text Primary**: #FFFFFF
- **Text Secondary**: #A1A1AA (Zinc 400)
- **Accent**: #FACC15 (Yellow 400 - para ratings)

### Tipografia
- **Font Family**: System font stack (sans-serif)
- **Headings**: Bold, tracking-wide
- **Body**: Regular, leading-relaxed

### Sistema Espacial
- Spacing base: 4px
- Container max-width: 1280px (7xl)
- Responsive breakpoints: sm, md, lg, xl, 2xl

### Filosofia de Movimento
- Hover em cards: scale(1.05), 300ms ease
- Modais: fade-in com scale, 200ms
- Scroll suave em carrosséis
- Transições de cor: 300ms

## 3. Layout & Estrutura

### Estrutura da Página
1. **Navbar Fixo** - Logo, links de navegação, busca, menu do usuário
2. **Hero Section** - Banner em destaque com imagem de backdrop
3. **Seções de Carrossel** - Linhas horizontais scrolláveis por categoria
4. **Footer** - Informações legais

### Responsividade
- Mobile-first approach
- Grid adaptativo: 2-6 colunas dependendo do breakpoint
- Menu hamburger em mobile
- Player com aspect-ratio 16:9

## 4. Features & Interações

### Sistema de Autenticação
- **Login**: Email + Senha
- **Cadastro**: Nome + Email + Senha
- **Persistência**: localStorage para sessão
- **Validações**: Email válido, senha mínimo 6 caracteres

### Reprodução de Conteúdo
- **Servidor 1**: Player nativo HTML5 para as fontes diretas de reprodução.
- **Servidor 2**: MyEmbed exclusivamente, carregado dentro de um iframe com sandbox de segurança.
- **Seleção de servidor**: Alternância direta entre Servidor 1 e Servidor 2 na página do conteúdo.
- **Filmes**: MyEmbed usa a rota `/filme/{tmdb_id}`.
- **Séries, animes e desenhos**: MyEmbed usa `/serie/{tmdb_id}/{temporada}/{episodio}`.
- **Séries**: Seleção de temporada e episódio antes/integrado ao player.

### Sistema "Continuar Assistindo"
- Salva automaticamente quando usuário clica em um título
- Armazena: ID TMDb, temporada, episódio, progresso
- Exibe barra de progresso visual
- Retoma de onde parou
- Limite de 10 itens recentes

### Busca
- Busca global em tempo real
- Filtra filmes e séries
- Redireciona para página de resultados

### Categorias
- Filmes Populares
- Séries em Alta
- Animes (originais do Japão)
- Desenhos (animações ocidentais)
- Tendências da Semana

## 5. Inventário de Componentes

### Navbar
- Logo clicável (volta ao início)
- Links de navegação com estado ativo
- Campo de busca (desktop)
- Menu hamburger (mobile)
- Menu do usuário (login/logout/perfil)

### MediaCard
- Poster artwork
- Hover: mostra sinopse e nota
- Transição suave de escala
- Link para página de detalhes

### MediaRow (Carrossel)
- Título da seção
- Botões de navegação lateral
- Scroll horizontal com snap
- Esconde scrollbar

### Hero
- Imagem de backdrop full-width
- Gradientes de sobreposição
- Botões "Assistir" e "Mais Informações"
- Destaque aleatório das tendências

### Player
- Container 16:9 responsivo
- Iframe embed fullscreen
- Overlay de servidor (3 pontinhos)
- Aviso de login para não autenticados

### AuthModal
- Toggle entre login/cadastro
- Validação de campos
- Indicador de loading
- Mensagens de erro
- Olho para mostrar/ocultar senha

### ServerSelector
- Menu dropdown discreto
- Indicação de servidor ativo
- Badge "Recomendado"
- fallback warnings

### ContinueWatching
- Carrossel horizontal
- Thumbnail + barra de progresso
- Botão de remover (X)
- Link direto para episódio

### UserMenu
- Avatar com inicial
- Dropdown com:
  - Nome e email
  - Continuar Assistindo (mini lista)
  - Limpar histórico
  - Sair

## 6. Abordagem Técnica

### Stack
- React 18 + TypeScript
- Vite
- Tailwind CSS
- React Router DOM
- Axios

### API Integration
- **TMDb API**: Base URL + API Key b07e721c77daa9ef0f0d429764a11a20
- **Idioma**: pt-BR fixo em todas as requisições
- **Endpoints**: trending, popular, search, details, seasons, episodes

### Player Embed URLs
```
Filmes: https://myembed.biz/filme/{TMDB_ID}
Séries: https://myembed.biz/serie/{TMDB_ID}
Episódio: https://myembed.biz/serie/{TMDB_ID}/{TEMPORADA}/{EPISODIO}
```

### Data Persistence
- **localStorage**: Usuários cadastrados, sessão atual, histórico de visualização
- **Chaves**:
  - `cineflix_users`: Array de usuários
  - `cineflix_user`: Sessão atual
  - `cineflix_history_{userId}`: Histórico por usuário

### Roteamento
```
/ -> Home (trending + categorias)
/details/:type/:id -> Detalhes + Player
/search?q=query -> Resultados de busca
/category/:id -> Categoria específica
```

## 7. Correções Recentes

### Search (Busca)
- Corrigido problema de rota "Not Found" usando React Router navigate
- Busca com debounce de 300ms
- Interface melhorada com mensagens de feedback

### Player 21:9 Widescreen
- Proporção do player alterada de 16:9 para 21:9 (Cinema)
- Botão "Tela Cheia" para expandir player
- Badge "DUBLADO" em verde para indicar áudio português
- Modo fullscreen imersivo com header e controles

### Continuar Assistindo
- Cards com aspect ratio 21:9 combinando com player
- Botão "ASSISTIR" visível nos cards
- Barra de progresso e porcentagem assistida
- Redirecionamento direto para episódio correto
