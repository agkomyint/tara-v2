/**
 * Runs before first paint (inline in the layout). It tells the page whether Orbit will be open on a wide screen,
 * and how, so its place is held from the start. Reads the keys the panel store and the panel save.
 */
export const orbitBootScript = () =>
  `try{var r=document.documentElement,l={};try{l=JSON.parse(localStorage.getItem("tara:v2:panel-layout")||"{}")||{}}catch(e){}var s=l.side==="left"?"left":"right";r.setAttribute("data-orbit-side",s);if(localStorage.getItem("tara:v2:panel")!=="shut"){r.setAttribute("data-orbit-boot",s);var w=Number(l.width);if(w>=25&&w<=75)r.style.setProperty("--orbit-boot-w",Math.round(w)+"%")}}catch(e){}`;
