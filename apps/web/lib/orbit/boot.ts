/**
 * Runs before first paint (inline in the layout). It tells the page whether Orbit will be open on a wide screen,
 * and how, so its place is held from the start. Reads the keys the panel store and the panel save.
 */
export const orbitBootScript = () =>
  `try{if(localStorage.getItem("tara:v2:panel")!=="shut"){var r=document.documentElement,l={};try{l=JSON.parse(localStorage.getItem("tara:v2:panel-layout")||"{}")||{}}catch(e){}r.setAttribute("data-orbit-boot",l.side==="left"?"left":"right");var w=Number(l.width);if(w>=25&&w<=75)r.style.setProperty("--orbit-boot-w",w+"%")}}catch(e){}`;
