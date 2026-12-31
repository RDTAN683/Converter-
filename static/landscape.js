// Pixel scene drawn at a low native resolution, then enlarged by the browser.
function drawLandscape() {
  const canvas = document.getElementById('landscape');
  const scale = Math.max(2, Math.round(innerWidth / 470));
  const W = canvas.width = Math.ceil(canvas.clientWidth / scale);
  const H = canvas.height = Math.ceil(canvas.clientHeight / scale);
  const g = canvas.getContext('2d');
  const night = document.documentElement.classList.contains('night');
  const tone = (day, dark) => night ? dark : day;
  let seed = 639;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const int = Math.floor;
  const box = (x,y,w,h,color) => {
    g.fillStyle = color;
    g.fillRect(int(x),int(y),int(w),int(h));
  };
  const sky = g.createLinearGradient(0,0,0,H*.89);
  sky.addColorStop(0,tone('#78c8ff','#111b41'));
  sky.addColorStop(.63,tone('#b6eaff','#364f91'));
  sky.addColorStop(1,tone('#fff4c9','#ba7fa3'));
  box(0,0,W,H,sky);
  if (night) {
    for(let i=0;i<W*.55;i++) box(rand()*W,rand()*H*.8,1,1,rand()>.5?'#eeeac6':'#8eabe3');
  }
  function cloud(x,y,k) {
    const row = (a,b,c,d,col) => box(x+a*k,y+b*k,Math.ceil(c*k),Math.ceil(d*k),col);
    const white = tone('#fffef4','#626da5'), blue = tone('#d8f3ff','#465588');
    for(const [a,b,c,d] of [[0,0,75,3],[5,-3,61,5],[8,-6,21,4],[13,-9,13,5],
      [21,-11,29,11],[24,-15,23,7],[29,-18,14,7],[33,-20,7,3],[45,-8,12,6],
      [51,-5,10,4],[60,-3,10,5],[80,0,5,2],[-9,2,6,1]]) row(a,b,c,d,white);
    for(const [a,b,c,d] of [[2,2,70,2],[13,1,28,2],[31,-1,12,3],[36,-3,8,4],[46,0,14,3],
      [56,-2,7,3],[64,1,9,1],[7,6,11,1],[60,6,6,1]]) row(a,b,c,d,blue);
  }
  cloud(W<300?-52:-21,H*.27,W<300?.99:1.34);
  cloud(W-(W<300?28:71),H*.215,W<300?.85:1.15);
  cloud(W*.20,H*.135,W<300?.30:.48);
  if (W>320) cloud(W*.74,H*.34,.53);
  cloud(-12,H*.515,.66);
  cloud(W-49,H*.51,.95);
  cloud(W*.083,H*.405,.37);
  function bird(x,y) {
    const ink = tone('#32597a','#b2c1eb');
    for(const [u,v] of [[0,0],[2,1],[3,2],[4,1],[6,0]]) box(x+u,y+v,2,1,ink);
  }
  if(W>325) {
    bird(W*.155,H*.31); bird(W*.185,H*.285); bird(W*.205,H*.335);
    bird(W*.826,H*.398); bird(W*.86,H*.373);
  }

  const water = H - int(Math.min(H*.124,48));
  const depth = Math.min(105,H*.32);
  const centerRoom = Math.max(0,water-document.querySelector(".notice").getBoundingClientRect().bottom / scale + scrollY/scale-6);
  // Ridges are piecewise linear. Each column has a jagged snow line and shaded facets.
  function ridge(heights, colors, snowy) {
    let j=0, rough=0;
    const points = heights.map(([x,y]) => [x*W,water-y*Math.min(depth,Math.max(centerRoom*2.1,depth*Math.min(1,Math.abs(x-.5)*3.05)))]);
    for (let x=0;x<W;x++) {
      if (x>=points[j+1][0]) j++;
      const [a,b]=points[j], [c,d]=points[j+1];
      rough=rough*.83+(rand()-.5)*1.7;
      const y=int(b+(d-b)*(x-a)/(c-a)+rough);
      const slope=d>b;
      const side=slope ? 1 : 0;
      box(x,y,1,water-y,colors[side]);
      if (!snowy) continue;
      const snowline=water-depth*.64+Math.sin(x*.6)*2+Math.sin(x*.19)*4+rough*1.2;
      if(y<snowline) box(x,y,1,snowline-y,colors[2+side]);
      for(let z=y+4;z<water-4;z++){
        const v = (x+int(z*.65)+int(Math.sin(z*.17)*2))%21;
        if(v<3 && rand()>.3) box(x,z,1,1,colors[z<snowline?3:1]);
        if(v>15 && rand()>.6 && z>snowline) box(x,z,1,1,colors[0]);
      }
    }
  }
  ridge([[0,.68],[.055,.82],[.085,.69],[.14,1],[.21,.67],[.244,.77],[.39,.31],
    [.51,.21],[.62,.38],[.7,.48],[.77,.75],[.79,.69],[.85,.98],[.935,.57],[.98,.7],[1,.63]],
    night?['#4a6093','#344978','#9b94c1','#7478af']:['#86cbea','#63abdc','#f4fbef','#c7eaf9'],true);
  ridge([[0,.62],[.07,.53],[.15,.34],[.23,.46],[.35,.22],[.49,.13],[.57,.21],
    [.65,.17],[.74,.38],[.81,.32],[.95,.63],[1,.67]],
    night?['#2d4375','#283d70']:['#469bbe','#509fc6']);
  const pineColors=night ? [['#202f58','#253b68','#314c77'],['#14254b','#192d56','#29436a'],['#0c1936','#11274b','#1a3860']]:
    [['#257c96','#338ba3','#4a9dab'],['#175b71','#207785','#359793'],['#112f47','#134b58','#236362']];
  function pine(x,y,h,layer) {
    const [base,shade,light]=pineColors[layer];
    box(x-1,y-h,2,h,base);
    for(let i=1;i<h*.94;i++) {
      const k=i/h, branch=(i%Math.max(3,int(h/7)))/Math.max(3,int(h/7));
      const half=int(h*(.024+.175*k)*(.56+.6*branch)+rand()*1.3);
      box(x-half,y-h+i,half*2+1,1,shade);
      box(x,y-h+i,half+1,1,base);
      if(branch<.63) box(x-half,y-h+i,half*.65+1,1,light);
      if(rand()>.6) box(x-half-1,y-h+i+1,2,1,shade);
    }
  }
  for(let layer=0;layer<2;layer++){
    for(let x=0;x<W;x++){
      const f=x/W;
      const hill=Math.abs(2*f-1)**1.7;
      const elevation=depth*(hill*(.41-layer*.19)+.062-layer*.064+.035*Math.sin(f*19+layer*4));
      const y=water-int(Math.max(0,elevation));
      box(x,y,1,water-y,pineColors[layer][0]);
      if(elevation>2 && x%2===0) pine(x,y+2,3+int(rand()*(layer*5+6)),layer);
    }
  }
  const lake=g.createLinearGradient(0,water,0,H);
  lake.addColorStop(0,tone('#8bdeee','#566eae')); lake.addColorStop(1,tone('#38a2cf','#1b3a67'));
  box(0,water,W,H-water,lake);
  for(let i=0;i<W*.93;i++) {
    const x=rand()*W, y=water+rand()*(H-water);
    const light=Math.abs(x/W-.5)<.12 && rand()<.65;
    box(x,y,1+rand()*9,1,light?tone('#effce5','#d6b4c9'):tone('#69c1dc','#466197'));
  }
  // Shoreline, with a wooden jetty extending from the cabin.
  const shore=water+int((H-water)*.52);
  function bank(right) {
    const width=int(W*(right?.298:.258));
    for(let i=0;i<width;i++) {
      const x=right?W-i-1:i, t=i/width;
      const y=int(shore-6+Math.max(0,(t-.7)*36)+Math.sin(t*15)*1.5+rand()*2);
      box(x,y,1,12,tone('#164656','#101e3b'));
      box(x,y,1,2,tone('#70ac70','#46647b'));
      box(x,y+7,1,rand()*6,tone('#207fa0','#142851'));
    }
  }
  bank(false); bank(true);
  const house=W-int(Math.min(W*.192,90));
  const base=shore-4;
  for(let i=0;i<11;i++) pine(house+int(rand()*62)-28,base+2,13+int(rand()*19),1);
  const wood=tone('#9e5437','#683d46'), trim=tone('#592e30','#311f38'), roof=tone('#f55a37','#aa3a42');
  box(house-13,base-12,29,13,trim);
  for(let j=0;j<6;j++) box(house-12,base-11+2*j,27,1,wood);
  box(house+6,base-23,4,10,trim);
  box(house+5,base-24,6,2,wood);
  for(let i=0;i<12;i++) {
    box(house-6-i,base-23+i,14+2*i,1,trim);
    if(i>0&&i<11) box(house-5-i,base-23+i,12+2*i,1,i%3===0?tone('#be392c','#712941'):roof);
    if(i>2) box(house-6-i,base-23+i,2*i-4,1,wood);
    box(house-7+i,base-23+i,3,1,trim);
  }
  box(house-16,base-12,34,2,trim);
  box(house-8,base-8,5,9,trim);
  for(const x of [house+2,house+9]) {
    box(x,base-8,5,5,trim); box(x+1,base-7,3,3,'#ffda6a');
    box(x+2,base-7,1,3,'#ff9748');
  }
  for(let i=0;i<6;i++) box(house+7+int(i*1.35),base-27-i*2,3+int(i/2),2,'#fffde697');
  const pier=int(W*.64);
  for(let x=pier;x<house;x+=12) box(x,shore-1,2,13,trim);
  box(pier-1,shore+2,house-pier+3,3,trim);
  box(pier-1,shore+2,house-pier+3,1,tone('#efab60','#a06058'));
  for(let i=0;i<2;i++) {
    const edge=i?W-1:0, sign=i?-1:1;
    for(let j=0;j<10;j++){
      const x=int(j*Math.min(W*.018,9));
      const y=H-int((H-water)*.52)+int(j*1.7);
      pine(edge+sign*x,y,int((1-j*.083)*depth*(.51+rand()*.45)),2);
    }
    for(let j=0;j<W*.35;j++){
      const height=int((H-water)*.45*(1-j/(W*.35))+rand()*3);
      box(edge+sign*j,H-height,1,height,pineColors[2][0]);
      if(rand()>.33) box(edge+sign*j,H-height-2,1,3,pineColors[2][2]);
    }
  }
}
new ResizeObserver(drawLandscape).observe(document.body);
