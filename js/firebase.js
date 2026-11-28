import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import { getDatabase } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-database.js";
const firebaseConfig={apiKey:"COLOQUE_AQUI",authDomain:"COLOQUE_AQUI",databaseURL:"COLOQUE_AQUI",projectId:"COLOQUE_AQUI",storageBucket:"COLOQUE_AQUI",messagingSenderId:"COLOQUE_AQUI",appId:"COLOQUE_AQUI"};
export const firebaseConfigured=!Object.values(firebaseConfig).some(v=>v==="COLOQUE_AQUI");
export const db=firebaseConfigured?getDatabase(initializeApp(firebaseConfig)):null;