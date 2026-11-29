# DuoMiraX

**Jogue junto.** 🎮

## Site

- [Abrir DuoMiraX — versão test](https://edusante2026-beep.github.io/DuoMiraX/versions/test/)
- [Ver o código-fonte desta tree no GitHub](https://github.com/edusante2026-beep/DuoMiraX/tree/test)

## Snake Duel

- 2 jogadores em 2 celulares
- Sala com código de 6 caracteres
- Jogador 1 verde e Jogador 2 vermelho
- Controles por toque e teclado
- Cobra, comida, pontuação e colisões
- Firebase Realtime Database para sincronização em tempo real

## Firebase

Projeto Firebase: `duoarcade`

Realtime Database: `https://duoarcade-default-rtdb.firebaseio.com/`

A configuração Web está em `js/firebase.js`. As regras do banco precisam permitir o teste e devem ser protegidas antes de uma publicação pública.

## Estrutura

DuoMiraX/
├── index.html
├── style.css
├── js/
│   ├── app.js
│   └── firebase.js
├── .github/
│   └── workflows/
│       └── pages.yml
└── README.md
