import { db } from "./firebase.js";
import { ref, set, get, update, onValue, onDisconnect, remove } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-database.js";

const $=id=>document.getElementById(id);
const home=$("home"), lobby=$("lobby"), game=$("game"), status=$("status");
let room="", player=0, stopRoom=null, snakeTimer=null, gameStarted=false;

function code(){return Math.random().toString(36).slice(2,8).toUpperCase()}
function show(el){[home,lobby,game].forEach(x=>x.classList.add("hidden"));el.classList.remove("hidden")}
function fail(msg){status.textContent=msg}

$("showJoin").onclick=()=>{$("joinBox").classList.toggle("hidden");$("roomInput").focus()};
$("createRoom").onclick=async()=>{room=code();player=1;await enterRoom(true)};
$("joinRoom").onclick=async()=>{room=$("roomInput").value.trim().toUpperCase();if(room.length!==6)return fail("Digite um código de 6 caracteres.");player=2;await enterRoom(false)};
$("leaveRoom").onclick=leave;
$("backHome").onclick=leave;

async function enterRoom(create){
  const r=ref(db,"rooms/"+room), snap=await get(r);
  if(create){
    if(snap.exists()){room=code();return enterRoom(true)}
    await set(r,{status:"waiting",player1:{connected:true}});
  }else{
    if(!snap.exists())return fail("Sala não encontrada.");
    if(snap.val().player2)return fail("Essa sala já está cheia.");
    await update(r,{player2:{connected:true},status:"ready"});
  }
  onDisconnect(ref(db,`rooms/${room}/player${player}/connected`)).remove();
  $("roomCode").textContent=room;$("gameRoom").textContent="Sala "+room;show(lobby);watchRoom(r);
}

function watchRoom(r){
  if(stopRoom)stopRoom();
  stopRoom=onValue(r,s=>{
    if(!s.exists()){resetLocal();return}
    const v=s.val();
    $("p2State").textContent=v.player2?"Conectado!":"Aguardando...";
    $("lobbyStatus").textContent=v.status==="ready"?"Os dois jogadores estão conectados!":"Envie o código para seu irmão.";
    $("startGame").classList.toggle("hidden",!(player===1&&v.status==="ready"));
    if(v.status==="playing"&&!gameStarted)startGame();
  });
}

$("startGame").onclick=()=>update(ref(db,"rooms/"+room),{status:"playing"});

function startGame(){
  gameStarted=true;show(game);$("gameState").textContent="Jogando!";initSnake();
}

function initSnake(){
  if(snakeTimer)clearInterval(snakeTimer);
  const c=$("board"),ctx=c.getContext("2d"),n=18,size=c.width/n;
  let state={x:player===1?4:13,y:9,dx:player===1?1:-1,dy:0};
  let remote={x:player===1?13:4,y:9,dx:player===1?-1:1,dy:0};
  const ownRef=ref(db,`rooms/${room}/game/player${player}`);
  const otherRef=ref(db,`rooms/${room}/game/player${player===1?2:1}`);
  const directions={up:[0,-1],down:[0,1],left:[-1,0],right:[1,0]};

  onValue(otherRef,s=>{if(s.exists()){remote=s.val();draw()}});
  const change=d=>{const [dx,dy]=directions[d];if(dx===-state.dx&&dy===-state.dy)return;state.dx=dx;state.dy=dy};
  document.querySelectorAll("[data-dir]").forEach(b=>b.onclick=()=>change(b.dataset.dir));
  window.onkeydown=e=>{const m={ArrowUp:"up",ArrowDown:"down",ArrowLeft:"left",ArrowRight:"right"}[e.key];if(m){e.preventDefault();change(m)}};

  function draw(){
    ctx.clearRect(0,0,c.width,c.height);ctx.fillStyle="#080c10";ctx.fillRect(0,0,c.width,c.height);
    ctx.fillStyle=player===1?"#00e676":"#ff3b4d";ctx.fillRect(state.x*size+2,state.y*size+2,size-4,size-4);
    ctx.fillStyle=player===1?"#ff3b4d":"#00e676";ctx.fillRect(remote.x*size+2,remote.y*size+2,size-4,size-4);
  }

  set(ownRef,state);draw();
  snakeTimer=setInterval(()=>{state.x=(state.x+state.dx+n)%n;state.y=(state.y+state.dy+n)%n;set(ownRef,state);draw()},180);
}

function resetLocal(){
  if(stopRoom){stopRoom();stopRoom=null}if(snakeTimer){clearInterval(snakeTimer);snakeTimer=null}
  gameStarted=false;room="";player=0;show(home);status.textContent="";
}

async function leave(){
  if(snakeTimer){clearInterval(snakeTimer);snakeTimer=null}
  if(stopRoom){stopRoom();stopRoom=null}
  if(room&&player){try{await remove(ref(db,`rooms/${room}/player${player}`))}catch(e){}try{await remove(ref(db,`rooms/${room}/game/player${player}`))}catch(e){}}
  room="";player=0;gameStarted=false;show(home);status.textContent="";
}