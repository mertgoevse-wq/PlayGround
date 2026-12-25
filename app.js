const chapters=[
 {label:'CHAPTER I',title:'The Vanishing Light',loc:'THE NORTH TOWER · 11:47 PM',story:'A star-shaped flame has vanished from the observatory lamp. At the stroke of midnight, every clock in Ravenbridge stopped—and your professor left behind only a sealed letter and one wet footprint.',clues:[['The Silver Key','A key marked with three ravens. It is warm to the touch.'],['Torn Diagram','A sketch of the clock tower, with a star circled in red ink.'],['Copper Thread','A thin green thread caught beneath the observatory window.']]},
 {label:'CHAPTER II',title:'Whispers in the Archive',loc:'THE WEST ARCHIVE · 12:19 AM',story:'The archive shelves have rearranged themselves. Among the forbidden histories, you find a margin note written in Professor Vale’s hand: “The star is not a map. It is an invitation.”',clues:[['Margin Note','Vale knew about the event, and hid the warning in a book about eclipses.'],['Empty Vial','A residue of blue powder clings to the vial’s glass stopper.'],['Raven Seal','An unfamiliar seal bears the face of a bird with five wings.']]},
 {label:'CHAPTER III',title:'The Clockmaker’s Chamber',loc:'THE CLOCK TOWER · 1:03 AM',story:'Behind the great gears, a hidden chamber opens. The copper thread connects to a mechanical star, but the final piece is missing: a memory from the one who stopped the clocks.',clues:[['Broken Gear','The gear teeth align with the seal from the archive.'],['Professor’s Letter','Vale predicted the theft and asked you to trust the smallest light.'],['Star Crystal','A tiny crystal glows only beneath the clock’s shadow.']]},
 {label:'CHAPTER IV',title:'A Choice at Dawn',loc:'THE GREAT COURTYARD · 5:28 AM',story:'The mystery resolves where it began. Every clue points to the observatory, yet the professor’s footprints lead somewhere else. One door remains open; another is only painted on the wall.',clues:[['Hidden Footprint','The wet print contains a glimmer of blue powder—proof it was a trail.'],['False Door','A painted door casts no shadow when the sunrise reaches it.'],['Final Truth','The vanished light is a signal, meant to wake the sleeping observatory.']]}
];
let chapter=0,found=new Set(),pending=null;
const $=s=>document.querySelector(s);
function render(){
 const c=chapters[chapter]; $('#chapterLabel').textContent=c.label; $('#title').textContent=c.title; $('#location').textContent=c.loc; $('#story').textContent=c.story;
 $('#chapters').innerHTML=chapters.map((x,i)=>`<button class="chapter ${i===chapter?'active':''} ${i<chapter?'done':''}" data-i="${i}"><span>${i<chapter?'✓':i+1}</span>${x.label.replace('CHAPTER ','CH. ')}</button>`).join('');
 document.querySelectorAll('.chapter').forEach(b=>b.onclick=()=>{chapter=+b.dataset.i;render()});
 $('#clues').innerHTML=c.clues.map((x,i)=>{const id=`${chapter}-${i}`;return `<button class="clue ${found.has(id)?'found':''}" data-id="${id}" data-i="${i}"><b>${found.has(id)?'✓':i+1}</b><span>${found.has(id)?x[0]:'Examine this clue'}</span></button>`}).join('');
 document.querySelectorAll('.clue').forEach(b=>b.onclick=()=>openClue(+b.dataset.i,b));
 updateProgress();
}
function openClue(i,button){const c=chapters[chapter].clues[i],id=`${chapter}-${i}`;pending={id,c};$('#modalType').textContent=found.has(id)?'EVIDENCE REVIEW':'EVIDENCE FOUND';$('#modalTitle').textContent=c[0];$('#modalText').textContent=c[1];$('#addEvidence').textContent=found.has(id)?'KEEP IN CASE FILE':'ADD TO CASE FILE';$('#modal').hidden=false}
function updateProgress(){const ids=[0,1,2,3].map(n=>chapters[n].clues.length).reduce((a,b)=>a+b,0);$('#progressText').textContent=`${found.size} / ${ids} clues`;$('#progressBar').style.width=`${found.size/ids*100}%`;$('#inventory').innerHTML=found.size?[...found].map(id=>`<span class="evidence-token">${(+id.split('-')[1]+1)}</span>`).join(''):'<span class="evidence-empty">No evidence yet</span>'}
$('#addEvidence').onclick=()=>{if(pending){found.add(pending.id);toast(`${pending.c[0]} added to the case file`)}$('#modal').hidden=true;render()};
$('#closeModal').onclick=()=>$('#modal').hidden=true; $('#modal').onclick=e=>{if(e.target===e.currentTarget)$('#modal').hidden=true};
$('#continueBtn').onclick=()=>{chapter=(chapter+1)%chapters.length;render();toast(chapter?chapters[chapter].title:'Returned to the first chapter')};
$('#homeBtn').onclick=()=>{chapter=0;render();toast('Case map restored')};
function toast(t){const el=$('#toast');el.textContent=t;el.classList.add('show');clearTimeout(el._timer);el._timer=setTimeout(()=>el.classList.remove('show'),2200)}
render();
