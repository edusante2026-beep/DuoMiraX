import { db } from "./firebase.js";
import { ref,set,get,update,onValue,onDisconnect,remove } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-database.js";

const $=id=>document.getElementById(id);
const home=$("home"),lobby=$("lobby"),game=$("game"),status=$("status");
let room="",player=0,stopRoom=null,stopGame=null,timer=null,gameStarted=false,solo=false,soloPlayer=1;
const DIR={up:[0,-1],down:[0,1],left:[-1,0],right:[1,0]},OPP={up:"down",down:"up",left:"right",right:"left"};

function code(){return Math.random().toString(36).slice(2,8).toUpperCase()}
function show(el){[home,lobby,game].forEach(x=>x.classList.add("hidden"));el.classList.remove("hidden")}
function fail(msg){status.textContent=msg}
function roomRef(){return ref(db,"rooms/"+room)}
function playerRef(n){return ref(db,"rooms/"+room+"/player"+n)}
function inputRef(n){return ref(db,"rooms/"+room+"/input/player"+n)}

$("showJoin").onclick=()=>{$("joinBox").classList.toggle("hidden");$("roomInput").focus()};
$("createRoom").onclick=async()=>{try{room=code();player=1;solo=false;await enterRoom(true)}catch(e){fail("Não foi possível criar a sala. Verifique o Firebase.")}};
$("joinRoom").onclick=async()=>{room=$("roomInput").value.trim().toUpperCase();if(!/^[A-Z0-9]{6}$/.test(room))return fail("Digite um código de 6 caracteres.");player=2;solo=false;try{await enterRoom(false)}catch(e){fail("Não foi possível entrar. Verifique o Firebase.")}};
$("soloGame").onclick=()=>{room="";player=1;solo=true;soloPlayer=1;gameStarted=false;show(game);$("gameRoom").textContent="Modo solo";$("gameState").textContent="Controle: P1";$("switchPlayer").classList.remove("hidden");startGame()};
$("switchPlayer").onclick=()=>{soloPlayer=soloPlayer===1?2:1;$("switchPlayer").textContent=soloPlayer===1?"Controlar P2":"Controlar P1";$("gameState").textContent="Controle: P"+soloPlayer};
$("leaveRoom").onclick=leave;$("backHome").onclick=leave;
$("startGame").onclick=()=>update(roomRef(),{status:"playing"});

async function enterRoom(create){
 const r=roomRef(),snap=await get(r);
 if(create){if(snap.exists()){room=code();return enterRoom(true)}await set(r,{status:"waiting",player1:{connected:true}})}
 else{if(!snap.exists())return fail("Sala não encontrada.");if(snap.val().player2)return fail("Essa sala já está cheia.");await update(r,{player2:{connected:true},status:"ready"})}
 await onDisconnect(playerRef(player)).remove();
 $("roomCode").textContent=room;$("gameRoom").textContent="Sala "+room;show(lobby);watchRoom();
}
function watchRoom(){
 if(stopRoom)stopRoom();
 stopRoom=onValue(roomRef(),s=>{
  if(!s.exists())return resetLocal();
  const v=s.val();
  $("p2State").textContent=v.player2?"Conectado!":"Aguardando...";
  $("lobbyStatus").textContent=v.status==="ready"?"Os dois jogadores estão conectados!":"Envie o código para seu irmão.";
  $("startGame").classList.toggle("hidden",!(player===1&&v.status==="ready"));
  if(v.status==="playing"&&!gameStarted)startGame();
 });
}
function startGame(){gameStarted=true;show(game);if(!solo)$("switchPlayer").classList.add("hidden");initGame()}

function initial(){return{running:true,winner:0,food:{x:9,y:9},p1:{snake:[{x:4,y:9},{x:3,y:9},{x:2,y:9}],dir:"right",score:0},p2:{snake:[{x:13,y:9},{x:14,y:9},{x:15,y:9}],dir:"left",score:0}}}

function initGame(){
 if(stopGame)stopGame();if(timer)clearInterval(timer);
 const canvas=$("board"),ctx=canvas.getContext("2d"),N=18,S=canvas.width/N;
 let state=initial();
 function change(d){
  if(!DIR[d])return;
  const n=solo?soloPlayer:player,current=state["p"+n]?.dir||"right";
  if(OPP[current]===d)return;
  if(solo)state["p"+n].dir=d;else set(inputRef(n),{dir:d});
 }
 document.querySelectorAll("[data-dir]").forEach(b=>b.onclick=()=>change(b.dataset.dir));
 window.onkeydown=e=>{const m={ArrowUp:"up",ArrowDown:"down",ArrowLeft:"left",ArrowRight:"right"}[e.key];if(m){e.preventDefault();change(m)}};
 function draw(){
  ctx.fillStyle="#080c10";ctx.fillRect(0,0,canvas.width,canvas.height);if(!state.p1||!state.p2)return;
  ctx.fillStyle="#ffcc33";ctx.fillRect(state.food.x*S+4,state.food.y*S+4,S-8,S-8);
  state.p1.snake.forEach((p,i)=>{ctx.fillStyle=i?"#00b85c":"#00e676";ctx.fillRect(p.x*S+2,p.y*S+2,S-4,S-4)});
  state.p2.snake.forEach((p,i)=>{ctx.fillStyle=i?"#d82f42":"#ff3b4d";ctx.fillRect(p.x*S+2,p.y*S+2,S-4,S-4)});
  $("score1").textContent=state.p1.score;$("score2").textContent=state.p2.score;
  $("gameState").textContent=solo?"Controle: P"+soloPlayer:(state.running?"Jogando!":(state.winner?"Jogador "+state.winner+" venceu!":"Empate!"));
 }
 function step(){
  if(!state.running)return;
  const next=JSON.parse(JSON.stringify(state));
  for(let n=1;n<=2;n++){const p=next["p"+n],h=p.snake[0],d=DIR[p.dir],nh={x:(h.x+d[0]+N)%N,y:(h.y+d[1]+N)%N};p.snake.unshift(nh);const eat=nh.x===next.food.x&&nh.y===next.food.y;if(eat){p.score++;let fx=Math.floor(Math.random()*N),fy=Math.floor(Math.random()*N);next.food={x:fx,y:fy}}else p.snake.pop()}
  const h1=next.p1.snake[0],h2=next.p2.snake[0],same=h1.x===h2.x&&h1.y===h2.y;
  const self=(h,a)=>a.slice(1).some(p=>p.x===h.x&&p.y===h.y);
  if(same||self(h1,next.p1.snake)||self(h2,next.p2.snake)){next.running=false;next.winner=next.p1.score===next.p2.score?0:(next.p1.score>next.p2.score?1:2)}
  state=next;draw();
 }
 if(solo){
  draw();timer=setInterval(step,180);
 }else{
  const stateRef=ref(db,"rooms/"+room+"/game");
  stopGame=onValue(stateRef,s=>{state=s.val()||{};draw()});
  if(player===1){
   onValue(inputRef(1),s=>{const d=s.val()?.dir;if(d&&DIR[d]&&state.p1&&OPP[state.p1.dir]!==d)state.p1.dir=d});
   onValue(inputRef(2),s=>{const d=s.val()?.dir;if(d&&DIR[d]&&state.p2&&OPP[state.p2.dir]!==d)state.p2.dir=d});
   set(stateRef,initial());timer=setInterval(()=>{if(state.running){const old=state;state=old;const next=JSON.parse(JSON.stringify(state));for(let n=1;n<=2;n++){const p=next["p"+n],h=p.snake[0],d=DIR[p.dir],nh={x:(h.x+d[0]+N)%N,y:(h.y+d[1]+N)%N};p.snake.unshift(nh);const eat=nh.x===next.food.x&&nh.y===next.food.y;if(eat){p.score++;next.food={x:Math.floor(Math.random()*N),y:Math.floor(Math.random()*N)}}else p.snake.pop()}const h1=next.p1.snake[0],h2=next.p2.snake[0],same=h1.x===h2.x&&h1.y===h2.y,self=(h,a)=>a.slice(1).some(p=>p.x===h.x&&p.y===h.y);if(same||self(h1,next.p1.snake)||self(h2,next.p2.snake)){next.running=false;next.winner=next.p1.score===next.p2.score?0:(next.p1.score>next.p2.score?1:2)}set(stateRef,next)}},180);
  }
 }
}
function resetLocal(){if(stopRoom){stopRoom();stopRoom=null}if(stopGame){stopGame();stopGame=null}if(timer){clearInterval(timer);timer=null}gameStarted=false;room="";player=0;solo=false;show(home);status.textContent=""}
async function leave(){if(timer){clearInterval(timer);timer=null}if(stopGame){stopGame();stopGame=null}if(stopRoom){stopRoom();stopRoom=null}if(room&&player){try{await remove(playerRef(player))}catch(e){}try{await remove(inputRef(player))}catch(e){}}room="";player=0;solo=false;gameStarted=false;show(home);status.textContent=""}
