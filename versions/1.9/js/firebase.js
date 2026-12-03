import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import { getDatabase } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-database.js";

const firebaseConfig = {
  apiKey: "AIzaSyBIQJaGYtFWuzMelPHgv_z1mG_JIilkazI",
  authDomain: "duoarcade.firebaseapp.com",
  databaseURL: "https://duoarcade-default-rtdb.firebaseio.com/",
  projectId: "duoarcade",
  storageBucket: "duoarcade.firebasestorage.app",
  messagingSenderId: "808246068828",
  appId: "1:808246068828:web:5103089a8951d98d88c899"
};

const app = initializeApp(firebaseConfig);
export const db = getDatabase(app);