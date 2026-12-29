const $ = selector => document.querySelector(selector)
const form = $('#editor')
const fields = form.elements
const submit = $('button[type=submit]')
const panel = $('#details')
const hint = $('#locationText')
const cancel = $('#cancel')
let current, point, draft, categories, busy = false, dirty = false, moving = false
const markers = new Map()
const endpoint = '/api/places'
const map = new maplibregl.Map({
  container:'map', center:[27.56,53.903], zoom:12, maxZoom:19,
  style:{version:8,sources:{osm:{
    type:'raster',tileSize:256,maxzoom:19,
    tiles:['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
    attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'
  }},layers:[{id:'osm',type:'raster',source:'osm'}]}
})
map.addControl(new maplibregl.NavigationControl({showCompass:false}))
map.on('error', () => message('Не удалось загрузить часть карты OSM.', true))
function message(text,error=false) {
  $('output').textContent = text
  $('output').classList.toggle('error',error)
}
async function request(path='',method='GET',body) {
  const res = await fetch(endpoint+path,{method,headers:{'Content-Type':'application/json','X-Admin-Request':'1'},body:JSON.stringify(body)})
  if (!res.ok) throw Error(await res.text())
  if (res.status!==204) return res.json()
}
function categoryColor(slug) {
  return categories.find(c=>c.slug===slug)?.color || '#526174'
}
function paintPin(el,slugs) {
  const colors=[...slugs].sort().map(categoryColor)
  const step=100/Math.max(1,colors.length)
  el.style.background=colors.length>1
    ? 'conic-gradient('+colors.map((color,i)=>color+' '+i*step+'% '+(i+1)*step+'%').join(', ')+')'
    : colors[0] || '#526174'
}
function previewCategories() {
  const m=current ? markers.get(current.ID) : draft
  if(m) paintPin(m.getElement(),new FormData(form).getAll('cats'))
}
function marker(p) {
  const el=document.createElement('button')
  el.type='button'
  el.className='pin'
  paintPin(el,p.categories || [])
  el.title=p.name
  el.setAttribute('aria-label',p.name)
  el.onclick=e=>{
    e.stopPropagation()
    if (p.id && !busy && leave()) openPlace(p.id)
  }
  return new maplibregl.Marker({element:el}).setLngLat([p.lon,p.lat]).addTo(map)
}
const filterButton=$('#filterButton')
const filterPanel=$('#filterPanel')
const filterOptions=$('#filterOptions')
const resetFilters=$('#resetFilters')
const selectedCategories=new Set()
const markerCategories=new Map()

function toggleFilters(open) {
  filterPanel.hidden=!open
  filterButton.setAttribute('aria-expanded',String(open))
}
function applyFilters() {
  let visible=0
  for(const [id,m] of markers) {
    const matches=!selectedCategories.size || markerCategories.get(id).some(slug=>selectedCategories.has(slug))
    m.getElement().hidden=!matches
    if(matches) visible++
  }
  const n=selectedCategories.size
  filterButton.textContent=n?'Категории · '+n:'Категории'
  filterButton.classList.toggle('active',n>0)
  resetFilters.disabled=!n
  $('#count').textContent=n?'Мест · '+visible+' из '+markers.size:'Мест · '+markers.size
  if(!$('#matches').hidden) showMatches()
}
function renderFilters() {
  filterOptions.replaceChildren()
  for(const slug of selectedCategories) {
    if(!categories.some(c=>c.slug===slug)) selectedCategories.delete(slug)
  }
  for(const c of categories) {
    const row=add(filterOptions,'div','','categoryRow')
    const label=add(row,'label')
    const box=add(label,'input')
    box.type='checkbox'
    box.value=c.slug
    box.checked=selectedCategories.has(c.slug)
    const swatch=add(label,'span','','swatch')
    swatch.style.backgroundColor=categoryColor(c.slug)
    swatch.setAttribute('aria-hidden','true')
    label.append(c.name)
    addPlaceCount(row,c)
    box.onchange=()=>{
      if(box.checked) selectedCategories.add(c.slug)
      else selectedCategories.delete(c.slug)
      applyFilters()
    }
  }
  filterButton.disabled=false
  applyFilters()
}
filterButton.onclick=()=>toggleFilters(filterPanel.hidden)
resetFilters.onclick=()=>{
  selectedCategories.clear()
  for(const box of filterOptions.querySelectorAll('input')) box.checked=false
  applyFilters()
  toggleFilters(false)
  filterButton.focus()
}
for(const event of ['pointerdown','focusin']) document.addEventListener(event,e=>{
  if(!$('#filters').contains(e.target)) toggleFilters(false)
})
$('#filters').onkeydown=e=>{
  if(e.key==='Escape'){toggleFilters(false);filterButton.focus()}
}

const searchInput=$('#placeSearch')
const matches=$('#matches')
let selectedIndex=-1
function closeSearch() {
  matches.hidden=true
  selectedIndex=-1
  searchInput.setAttribute('aria-expanded','false')
  searchInput.removeAttribute('aria-activedescendant')
}
function normalizeName(text) {
  return text.toLowerCase().replaceAll('ё','е').trim().replace(/\s+/g,' ')
}
async function choosePlace(id,category) {
  if(busy || !leave()) return
  const fromList=placesDialog.open
  if(fromList) {
    if(categoryDialog.open && !canLeaveCategory()) return
    placesDialog.close()
    if(categoryDialog.open) categoryDialog.close()
    toggleFilters(false)
    if(markers.get(id).getElement().hidden) {
      if(category) selectedCategories.add(category.slug)
      else selectedCategories.clear()
      renderFilters()
    }
  }
  closeSearch()
  searchInput.blur()
  searchInput.disabled=true
  try {
    if(await openPlace(id)) {
      searchInput.value=''
      if(fromList && innerWidth<=720) $('#map').scrollIntoView()
      map.easeTo({center:[current.Lon,current.Lat],zoom:Math.max(map.getZoom(),15),duration:550})
    }
  } finally {searchInput.disabled=false}
}
function showMatches() {
  closeSearch()
  matches.replaceChildren()
  const query=normalizeName(searchInput.value)
  if(!query || busy) return
  const results=[]
  for(const [id,m] of markers) {
    if(m.getElement().hidden) continue
    const name=m.getElement().title
    const index=normalizeName(name).indexOf(query)
    if(index>=0) results.push({id,name,index})
  }
  results.sort((a,b)=>a.index-b.index || a.name.localeCompare(b.name,'ru'))
  for(const {id,name} of results) {
    const option=add(matches,'div')
    option.id='match-'+id
    option.setAttribute('role','option')
    option.setAttribute('aria-selected','false')
    add(option,'span',name)
    add(option,'small','ID '+id)
    option.onclick=()=>choosePlace(id)
  }
  if(!results.length) add(matches,'div','Ничего не найдено')
  matches.hidden=false
  matches.scrollTop=0
  searchInput.setAttribute('aria-expanded','true')
}
searchInput.oninput=searchInput.onfocus=showMatches
searchInput.onclick=()=>{if(matches.hidden) showMatches()}
searchInput.onkeydown=e=>{
  if(e.isComposing) return
  if(e.key==='Escape'){closeSearch();return}
  if(!['ArrowDown','ArrowUp','Enter'].includes(e.key)) return
  e.preventDefault()
  if(matches.hidden) showMatches()
  const options=matches.querySelectorAll('[role=option]')
  if(!options.length || matches.hidden) return
  if(e.key==='Enter'){options[Math.max(0,selectedIndex)].click();return}
  options[selectedIndex]?.setAttribute('aria-selected','false')
  selectedIndex=e.key==='ArrowDown'?(selectedIndex+1)%options.length:
    selectedIndex<=0?options.length-1:selectedIndex-1
  const option=options[selectedIndex]
  option.setAttribute('aria-selected','true')
  searchInput.setAttribute('aria-activedescendant',option.id)
  option.scrollIntoView({block:'nearest'})
}
for(const event of ['pointerdown','focusin']) document.addEventListener(event,e=>{
  if(!$('#searchBox').contains(e.target)) closeSearch()
})
async function load() {
  const data=await request()
  if(data.production) {
    $('header strong').textContent='Vandrouka · LIVE'
    $('header').style.backgroundColor='#812d26'
    if(!current && !draft) $('#locationText').textContent='Основная база · изменения сразу видны пользователям'
  }
  categories=data.categories
  $('#count').disabled=false
  searchInput.disabled=false
  for (const m of markers.values()) m.remove()
  markers.clear()
  markerCategories.clear()
  for (const p of data.places) {
    markers.set(p.id,marker(p))
    markerCategories.set(p.id,p.categories)
  }
  renderFilters()
}
function leave() {
  return !dirty || confirm('Отменить несохранённые изменения?')
}
form.oninput=()=>{dirty=true}
window.onbeforeunload=e=>{if(dirty || categoryDirty){e.preventDefault();e.returnValue=''}}
function reset(newPlace=true) {
  if(current){
    const m=markers.get(current.ID)
    m?.getElement().classList.remove('selected')
    if(m) paintPin(m.getElement(),current.Categories)
    m?.setLngLat([current.Lon,current.Lat])
  }
  draft?.remove()
  $('#removePlace').hidden=true
  draft=current=point=null
  panel.replaceChildren()
  form.reset()
  $('h1').textContent='Новое место'
  hint.textContent='Выберите маркер для правки или свободное место для добавления'
  submit.textContent='Добавить место'
  submit.disabled=cancel.hidden=true
  moving=dirty=false
  if(newPlace && categories) render({
    Categories:[], HoursKnown:true, PriceKnown:true,
    OpeningHours:Object.fromEntries(Object.keys(days).map(day=>[day,['00:00-24:00']])),
    OpeningExceptions:[], Prices:[{Kind:'free',Amount:0}], Links:[{Kind:'article',Title:'Источник'}],
    VerifiedAt:new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/Minsk'})
  })
  form.scrollTop=0
  message('')
}
cancel.onclick=()=>{if(!busy && leave()) reset()}
function setPoint(lat,lon) {
  if (!(lat>=53.75 && lat<=54.05 && lon>=27.3 && lon<=27.85)){
    message('Выберите координаты в пределах Минска',true)
    return
  }
  point={lat,lon}
  if (!current && !draft) draft=marker({lat,lon,name:'Новое место',categories:new FormData(form).getAll('cats')})
  const m=current ? markers.get(current.ID) : draft
  m.setLngLat([lon,lat]).getElement().classList.add('selected')
  hint.textContent=lat.toFixed(6)+', '+lon.toFixed(6)+' · Минск'
  submit.disabled=cancel.hidden=moving=false
  message('')
}
map.on('click',({lngLat})=>{
  if (busy || !categories || (current && !moving)) return
  setPoint(lngLat.lat,lngLat.lng)
  if(point && !moving){
    fields.Lat.value=point.lat
    fields.Lon.value=point.lon
  }
  dirty=true
})
function add(parent,tag,text='',cls='') {
  const el=document.createElement(tag)
  el.textContent=text
  el.className=cls
  parent.append(el)
  return el
}
function action(parent,text,fn) {
  const el=add(parent,'button',text,'secondary')
  el.type='button'
  el.onclick=fn
  return el
}
function field(parent,title,key,value,type='text',attrs={}) {
  const label=add(parent,'label',title)
  const options=typeof type==='object'
  const el=add(label,options?'select':type==='textarea'?'textarea':'input')
  if(options) for(const [id,title] of Object.entries(type)) el.add(new Option(title,id))
  else if(type!=='textarea') el.type=type
  if(type==='checkbox') el.checked=value
  else el.value=value??''
  if(key) el.name=key
  Object.assign(el,attrs)
  return el
}
const days={monday:'Пн',tuesday:'Вт',wednesday:'Ср',thursday:'Чт',friday:'Пт',saturday:'Сб',sunday:'Вс'}
const editorial={story:'История',website:'Сайт',schedule:'Режим работы',hours_detail:'Подробнее о графике',price:'Стоимость',price_detail:'Подробнее о цене'}
function collection(key,title,items,render) {
  add(panel,'h2',title)
  const list=add(panel,'div')
  list.id=key
  function row(item) {
    const box=add(list,'div','','entry')
    render(box,item)
    action(box,'Удалить',()=>{box.remove();dirty=true})
  }
  items.forEach(row)
  action(panel,'+ Добавить',()=>{row({});dirty=true})
}
function render(v) {
  add(panel,'h2','Координаты')
  const coords=add(panel,'div','','pair')
  for(const [k,title,min,max] of [['Lat','Широта',53.75,54.05],['Lon','Долгота',27.3,27.85]]){
    const el=field(coords,title,k,v[k],'number',{min,max,step:'any',required:true})
    el.onchange=()=>setPoint(+fields.Lat.value,+fields.Lon.value)
  }
  action(panel,'Переместить на карте',()=>{
    moving=true
    hint.textContent='Нажмите на новое место на карте'
    message(hint.textContent)
    $('#map').scrollIntoView()
  })
  add(panel,'h2','Категории')
  const group=add(panel,'div','','categories')
  group.onchange=previewCategories
  fillCategories(group,v.Categories)
  action(panel,'Управление категориями',manageCategories)
  add(panel,'h2','Расписание')
  const hoursKnown=field(panel,' Время работы известно','HoursKnown',v.HoursKnown,'checkbox')
  add(panel,'small','Например, 09:00-13:00, 14:00-18:00. Пустой день — выходной. Для круглосуточной работы укажите 00:00-24:00.')
  for(const [key,title] of Object.entries(days)) field(panel,title,key,v.OpeningHours?.[key]?.join(', '))
  collection('exceptions','Особые даты',v.OpeningExceptions,(box,e)=>{
    field(box,'Дата','',e.Date,'date',{required:true})
    field(box,'Часы (пусто — закрыто)','',e.Hours?.[0])
    field(box,'Примечание','',e.Note,'text',{maxLength:500})
  })
  const priceKnown=field(panel,' Стоимость известна','PriceKnown',v.PriceKnown,'checkbox')
  collection('prices','Билеты',v.Prices,(box,p)=>{
    const kind=field(box,'Тип','',p.Kind||'adult',{adult:'Взрослый',discount:'Льготный',free:'Бесплатно'})
    const amount=field(box,'Цена, BYN','',p.Amount??0,'number',{required:true,min:0,step:0.01})
    kind.onchange=()=>{if(kind.value==='free') amount.value=0}
    amount.oninput=()=>{if(+amount.value>0 && kind.value==='free') kind.value='adult'}
  })
  function toggleKnown(control,start,end) {
    const group=document.createElement('fieldset')
    start.before(group)
    while(group.nextElementSibling && group.nextElementSibling!==end) group.append(group.nextElementSibling)
    control.onchange=()=>{group.disabled=group.hidden=!control.checked}
    control.onchange()
  }
  toggleKnown(hoursKnown,hoursKnown.parentElement.nextElementSibling,priceKnown.parentElement)
  toggleKnown(priceKnown,priceKnown.parentElement.nextElementSibling,null)
  collection('links','Источники',v.Links,(box,l)=>{
    field(box,'Тип','',l.Kind||'article',{official:'Официальный',article:'Статья',encyclopedia:'Энциклопедия'})
    field(box,'Ссылка','',l.URL,'url',{required:true,maxLength:500})
    field(box,'Подпись','',l.Title,'text',{maxLength:300})
  })
  add(panel,'h2','Текст карточки')
  for(const [key,title] of Object.entries(editorial)) field(panel,title,key,v.Editorial?.[key],key==='website'?'url':'textarea')
  field(panel,'Дата проверки','VerifiedAt',v.VerifiedAt,'date',{required:true})
  if(!v.ID) return
  add(panel,'small','Минск · ID '+v.ID+' · Активно')
  for(const [key,title] of [['Created','Создано'],['Updated','Изменено']]) add(panel,'small',title+' '+new Date(v[key]).toLocaleString('ru'))
}
async function openPlace(id) {
  busy=true
  try {
    const v=await request('/'+id)
    reset(false)
    current=v
    $('#removePlace').hidden=false
    $('h1').textContent='Правка места'
    submit.textContent='Сохранить изменения'
    for(const [key,val] of Object.entries({name:v.Name,slug:v.Slug,summary:v.Summary,importance:v.Importance,minutes:v.VisitMinutes})) fields[key].value=val
    fields.mustSee.checked=v.MustSee
    fields.booking.checked=v.Booking
    render(v)
    setPoint(v.Lat,v.Lon)
    if(innerWidth<=720) form.scrollIntoView()
    return true
  } catch(e){message(e.message,true)}
  finally{busy=false}
}
function rows(key) {
  return Array.from($('#'+key).children,box=>Array.from(box.querySelectorAll('input,select'),el=>el.value.trim()))
}
function edited(d) {
  const OpeningHours={}
  for(const day of Object.keys(days)) if(d[day]?.trim()) OpeningHours[day]=d[day].split(',').map(s=>s.trim())
  const Editorial=Object.fromEntries(Object.keys(editorial).map(k=>[k,d[k]]))
  return {...current,Name:d.name,Slug:d.slug,Summary:d.summary,Lat:+d.Lat,Lon:+d.Lon,VisitMinutes:+d.minutes,
    Importance:+d.importance,MustSee:!!d.mustSee,Booking:!!d.booking,VerifiedAt:d.VerifiedAt,
    Categories:new FormData(form).getAll('cats'),HoursKnown:!!d.HoursKnown,OpeningHours,
    OpeningExceptions:!d.HoursKnown?[]:rows('exceptions').map(([Date,h,Note])=>({Date,Hours:h?[h]:[],Closed:!h,Note})),
    PriceKnown:!!d.PriceKnown,Prices:!d.PriceKnown?[]:rows('prices').map(([Kind,n])=>({Kind,Amount:+n,Currency:'BYN'})),
    Links:rows('links').map(([Kind,URL,Title])=>({Kind,URL,Title})),
    Editorial:current?.Editorial||Object.values(Editorial).some(Boolean)?Editorial:null}
}
form.onsubmit=async e=>{
  e.preventDefault()
  if(!point||busy) return
  const d=Object.fromEntries(new FormData(form))
  const id=current?.ID
  busy=submit.disabled=true
  form.inert=true
  message('Сохранение…')
  try {
    const result=await request(id?'/'+id:'',id?'PUT':'POST',edited(d))
    reset(false)
    await load()
    if(!await openPlace(id || result.id)) return
    message('Сохранено · '+d.name+(markers.get(current.ID).getElement().hidden?' · Скрыто фильтром':''))
  } catch(e){message(e.message,true)}
  finally{busy=form.inert=false;submit.disabled=!point}
}
reset()
load().then(()=>reset()).catch(e=>message(e.message,true))

const deleteDialog=$('#deleteDialog')
$('#removePlace').onclick=()=>{
  if (!current || busy) return
  $('#deleteName').textContent=current.Name
  $('#deleteNote').textContent='Место исчезнет с карты и из активного каталога. История посещений сохранится.'+
    (dirty?' Несохранённые изменения будут потеряны.':'')
  deleteDialog.showModal()
}
$('#keepPlace').onclick=()=>deleteDialog.close()
$('#confirmDelete').onclick=async()=>{
  if (!deleteDialog.open || !current || busy) return
  const {ID,Updated,Name}=current
  deleteDialog.close()
  busy=form.inert=true
  message('Удаление…')
  try {
    await request('/'+ID,'DELETE',{ID,Updated})
    markers.get(ID)?.remove()
    markers.delete(ID)
    markerCategories.delete(ID)
    renderFilters()
    reset()
    message('Удалено с карты · '+Name)
  } catch(e){message(e.message,true)}
  finally{busy=form.inert=false}
}

const trashDialog=$('#trash')
const trashStatus=$('#trashStatus')
const trashList=$('#trashList')
function describePlace(parent,v) {
  const list=add(parent,'dl')
  function item(label,value) {
    if(value==null || value==='') return
    add(list,'dt',label)
    add(list,'dd',String(value))
  }
  item('Описание',v.Summary)
  item('Идентификатор',v.Slug)
  item('Координаты',v.Lat+', '+v.Lon)
  item('Категории',v.Categories.map(k=>categories?.find(c=>c.slug===k)?.name||k).join(', '))
  item('Посещение',v.VisitMinutes+' мин · Важность '+v.Importance+' из 5'+
    (v.MustSee?' · Обязательно посетить':'')+(v.Booking?' · По записи':''))
  item('График',v.HoursKnown?Object.entries(days).map(([key,title])=>
    title+' · '+(v.OpeningHours?.[key]?.join(', ')||'выходной')).join('\n'):'Неизвестен')
  item('Особые даты',v.OpeningExceptions.map(e=>[e.Date,e.Closed?'Закрыто':e.Hours.join(', '),e.Note].filter(Boolean).join(' · ')).join('\n'))
  const kinds={adult:'Взрослый',discount:'Льготный',free:'Бесплатно'}
  item('Билеты',v.PriceKnown?v.Prices.map(p=>p.Kind==='free'?'Бесплатно':
    (kinds[p.Kind]||p.Kind)+' · '+p.Amount+' '+p.Currency).join('\n'):'Стоимость неизвестна')
  item('Источники',v.Links.map(l=>[l.Title,l.URL].filter(Boolean).join(' · ')).join('\n'))
  for(const [key,title] of Object.entries(editorial)) item(title,v.Editorial?.[key])
  item('Дата проверки',v.VerifiedAt)
}
async function restorePlace(v) {
  if(busy) return
  busy=true
  trashList.inert=true
  $('#closeTrash').disabled=true
  trashStatus.textContent='Восстановление…'
  try {
    await request('/'+v.ID+'/restore','POST',{ID:v.ID,Updated:v.Updated})
    markers.get(v.ID)?.remove()
    markers.set(v.ID,marker({id:v.ID,name:v.Name,lat:v.Lat,lon:v.Lon,categories:v.Categories}))
    markerCategories.set(v.ID,v.Categories)
    renderFilters()
    trashDialog.close()
    map.easeTo({center:[v.Lon,v.Lat],zoom:Math.max(map.getZoom(),14)})
    message('Восстановлено · '+v.Name+(markers.get(v.ID).getElement().hidden?' · Скрыто фильтром':''))
  } catch(e){trashStatus.textContent=e.message}
  finally{busy=trashList.inert=$('#closeTrash').disabled=false}
}
$('#closeTrash').onclick=()=>trashDialog.close()
trashDialog.oncancel=e=>{if(busy) e.preventDefault()}
$('#trashButton').onclick=async()=>{
  if(busy) return
  trashList.replaceChildren()
  trashStatus.textContent='Загрузка…'
  trashDialog.showModal()
  try {
    const places=await request('/trash')
    trashStatus.textContent=places.length?'Удалённых мест · '+places.length:'Корзина пуста'
    for(const v of places) {
      const row=add(trashList,'article')
      const details=add(row,'details')
      add(details,'summary',v.Name)
      describePlace(details,v)
      add(row,'small','Минск · ID '+v.ID+' · '+new Date(v.Updated).toLocaleString('ru'))
      const restore=add(row,'button','Восстановить на карте')
      restore.type='button'
      restore.onclick=()=>restorePlace(v)
      const remove=add(row,'button','Удалить навсегда','purge')
      remove.type='button'
      remove.onclick=()=>confirmPurge(v,row)
    }
  } catch(e){trashStatus.textContent=e.message}
}

const purgeDialog=$('#purgeDialog')
$('#cancelPurge').onclick=()=>purgeDialog.close()
function confirmPurge(v,row) {
  if(busy || purgeDialog.open) return
  $('#purgeName').textContent=v.Name+' · ID '+v.ID
  $('#confirmPurge').onclick=async()=>{
    if(busy || !purgeDialog.open) return
    busy=trashList.inert=$('#closeTrash').disabled=true
    purgeDialog.close()
    trashStatus.textContent='Удаление…'
    try {
      await request('/trash/'+v.ID,'DELETE',{ID:v.ID,Updated:v.Updated})
      row.remove()
      const count=trashList.childElementCount
      trashStatus.textContent=count?'Удалённых мест · '+count:'Корзина пуста'
    } catch(e) {
      trashStatus.textContent=e.message
      trashDialog.scrollTop=0
    } finally {
      busy=trashList.inert=$('#closeTrash').disabled=false
      $('#closeTrash').focus({preventScroll:true})
    }
  }
  purgeDialog.showModal()
}

function fillCategories(group,selected) {
  group.replaceChildren()
  for(const c of categories) {
    const box=field(group,c.name,'cats',selected.includes(c.slug),'checkbox',{value:c.slug})
    const dot=add(box.parentElement,'span','','swatch')
    dot.style.backgroundColor=c.color
    box.after(dot)
  }
}

const categoryDialog=$('#categoryDialog')
const categoryForm=$('#categoryForm')
const categoryName=$('#categoryName')
const categoryColorInput=$('#categoryColor')
const categoryHex=$('#categoryHex')
const categoryStatus=$('#categoryStatus')
let editingCategory=null
let categoryDirty=false
function canLeaveCategory() {
  return !busy && (!categoryDirty || confirm('Отменить несохранённые изменения категории?'))
}
function selectCategory(c) {
  editingCategory=c
  $('#removeCategory').hidden=!c
  categoryDirty=false
  categoryStatus.textContent=''
  categoryName.value=c?.name||''
  categoryHex.value=categoryColorInput.value=c?.color||'#bf3987'
  $('#categoryMode').textContent=c?'Изменить категорию':'Новая категория'
  $('#saveCategory').textContent=c?'Сохранить изменения':'Создать категорию'
  const list=$('#categoryList')
  list.replaceChildren()
  for(const item of categories) {
    const row=add(list,'div','','categoryRow')
    const btn=action(row,item.name,()=>{
      if(canLeaveCategory()) selectCategory(item)
    })
    btn.setAttribute('aria-pressed',String(item===c))
    const dot=add(btn,'span','','swatch')
    dot.style.backgroundColor=item.color
    btn.prepend(dot)
    addPlaceCount(row,item)
  }
  categoryName.focus()
}
function manageCategories() {
  if(busy || !categories) return
  toggleFilters(false)
  categoryDialog.showModal()
  selectCategory(null)
}
$('#manageCategories').onclick=manageCategories
$('#newCategory').onclick=()=>{if(canLeaveCategory()) selectCategory(null)}
$('#closeCategories').onclick=()=>{if(canLeaveCategory()) categoryDialog.close()}
categoryDialog.oncancel=e=>{if(!canLeaveCategory()) e.preventDefault()}
categoryDialog.onclose=()=>{categoryDirty=false}
categoryForm.oninput=()=>{categoryDirty=true}
categoryColorInput.oninput=()=>{categoryHex.value=categoryColorInput.value}
categoryHex.oninput=()=>{
  if(categoryHex.validity.valid) categoryColorInput.value=categoryHex.value
}
categoryForm.onsubmit=async e=>{
  e.preventDefault()
  if(busy) return
  const c=editingCategory
  busy=categoryDialog.inert=true
  categoryStatus.classList.remove('error')
  categoryStatus.textContent='Сохранение…'
  try {
    const body={...c,name:categoryName.value,color:categoryHex.value}
    const res=await fetch('/api/categories'+(c?'/'+encodeURIComponent(c.slug):''),{
      method:c?'PUT':'POST',headers:{'Content-Type':'application/json','X-Admin-Request':'1'},body:JSON.stringify(body)
    })
    if(!res.ok) throw Error(await res.text())
    const saved=await res.json()
    categories=categories.filter(item=>item.slug!==saved.slug).concat(saved)
      .sort((a,b)=>a.name.localeCompare(b.name,'ru'))
    const group=$('#details .categories')
    if(group) fillCategories(group,new FormData(form).getAll('cats'))
    for(const [id,m] of markers) paintPin(m.getElement(),markerCategories.get(id))
    previewCategories()
    renderFilters()
    selectCategory(saved)
    categoryStatus.textContent=c?'Изменения сохранены':'Категория создана'
  } catch(err) {
    categoryStatus.classList.add('error')
    categoryStatus.textContent=err.message
  } finally {busy=categoryDialog.inert=false}
}

const removalDialog=$('#categoryDeleteDialog')
const replacementBox=$('#replacementCategory')
const confirmRemoval=$('#confirmCategoryDelete')
$('#cancelCategoryDelete').onclick=()=>removalDialog.close()
replacementBox.onchange=()=>{confirmRemoval.disabled=!replacementBox.value}

function updateAfterRemoval({slug,replacement},changes) {
  function remap(slugs) {
    return [...new Set(slugs.map(s=>s===slug?replacement:s).filter(Boolean))]
  }
  categories=categories.filter(c=>c.slug!==slug)
  if(selectedCategories.delete(slug) && replacement) selectedCategories.add(replacement)
  for(const [id,slugs] of markerCategories) {
    if(!slugs.includes(slug)) continue
    const next=remap(slugs)
    markerCategories.set(id,next)
    paintPin(markers.get(id).getElement(),next)
  }
  if(current) {
    const change=changes.find(row=>row.id===current.ID)
    if(change && change.before===current.Updated) current.Updated=change.after
    current.Categories=remap(current.Categories)
  }
  const group=$('#details .categories')
  if(group) fillCategories(group,remap(new FormData(form).getAll('cats')))
  previewCategories()
  renderFilters()
  selectCategory(null)
  categoryStatus.classList.remove('error')
  categoryStatus.textContent=changes.length?'Категория удалена. Перенесено точек: '+changes.length:'Категория удалена'
}

$('#removeCategory').onclick=async()=>{
  if(!editingCategory || busy) return
  const c=editingCategory
  busy=true
  categoryForm.inert=true
  categoryStatus.textContent=''
  try {
    const url='/api/categories/'+encodeURIComponent(c.slug)
    const response=await fetch(url+'/usage')
    if(!response.ok) throw Error('Не удалось проверить точки. Обновите страницу.')
    const usage=await response.json()
    if(usage.updated!==c.updated) throw Error('Категория изменилась. Обновите страницу.')
    const count=usage.places.length
    const choices=categories.filter(item=>item.slug!==c.slug)
    $('#categoryDeleteName').textContent=c.name
    let note=count?'Привязано точек с учётом корзины: '+count+'. Другие категории этих точек сохранятся.':'Привязанных точек нет.'
    if(count && !choices.length) note+=' Сначала создайте категорию для переноса.'
    if(categoryDirty) note+=' Несохранённые изменения категории будут потеряны.'
    $('#categoryDeleteNote').textContent=note+' Удаление необратимо.'
    $('#replacementLabel').hidden=!count || !choices.length
    replacementBox.replaceChildren(new Option('Выберите категорию',''))
    for(const item of choices) replacementBox.add(new Option(item.name,item.slug))
    confirmRemoval.disabled=count>0
    confirmRemoval.textContent=count?'Перенести и удалить':'Удалить'
    confirmRemoval.onclick=async()=>{
      if(!removalDialog.open || busy || (count && !replacementBox.value)) return
      const body={...usage,replacement:replacementBox.value}
      busy=true
      removalDialog.close()
      categoryDialog.inert=true
      try {
        const res=await fetch(url,{method:'DELETE',headers:{'Content-Type':'application/json','X-Admin-Request':'1'},body:JSON.stringify(body)})
        if(!res.ok) throw Error(await res.text())
        updateAfterRemoval(body,await res.json())
      } catch(err) {
        categoryStatus.classList.add('error')
        categoryStatus.textContent=err.message
      } finally {busy=categoryDialog.inert=false}
    }
    removalDialog.showModal()
  } catch(err) {
    categoryStatus.classList.add('error')
    categoryStatus.textContent=err.message
  } finally {busy=categoryForm.inert=false}
}


const placesDialog=$('#categoryPlaces')
$('#closePlaces').onclick=()=>placesDialog.close()

function addPlaceCount(row,category) {
  const ids=[]
  for(const [id,slugs] of markerCategories) {
    if(slugs.includes(category.slug)) ids.push(id)
  }
  const button=add(row,'button',String(ids.length),'placeCount')
  button.type='button'
  button.title='Показать места на карте'
  button.setAttribute('aria-label',category.name+' · мест на карте: '+ids.length)
  button.setAttribute('aria-haspopup','dialog')
  button.onclick=()=>showPlaces(ids,category)
}

$('#count').onclick=()=>showPlaces([...markers.keys()])
function showPlaces(ids,category) {
  if(busy) return
  const list=$('#placesList')
  const input=$('#listSearch')
  const selected=new Set()
  const bySlug=new Map(categories.map(c=>[c.slug,c]))
  const places=ids.map(id=>({id,name:markers.get(id).getElement().title,
    categories:markerCategories.get(id).map(slug=>bySlug.get(slug)).filter(Boolean)}))
  const options=$('#listOptions')
  const clear=$('#clearListFilters')
  $('#listFilters').hidden=!!category
  options.replaceChildren()
  function badge(parent,c) {
    const chip=add(parent,'span','','listChip')
    const dot=add(chip,'span','','swatch')
    dot.style.backgroundColor=c.color
    chip.append(c.name)
  }
  if(!category) for(const c of categories) {
    const label=add(options,'label')
    const box=add(label,'input')
    box.type='checkbox'
    box.value=c.slug
    badge(label,c)
    box.onchange=()=>{
      if(box.checked) selected.add(c.slug)
      else selected.delete(c.slug)
      renderList()
    }
  }
  clear.onclick=()=>{
    selected.clear()
    for(const box of options.querySelectorAll('input')) box.checked=false
    renderList()
  }
  places.sort((a,b)=>a.name.localeCompare(b.name,'ru',{numeric:true}) || a.id-b.id)
  $('#placesTitle').textContent=category?.name || 'Все места'
  input.value=''
  function renderList() {
    const query=normalizeName(input.value)
    clear.disabled=!selected.size
    const results=places.filter(place=>normalizeName(place.name).includes(query) &&
      (!selected.size || place.categories.some(c=>selected.has(c.slug))))
    list.replaceChildren()
    const total=$('#placesTotal')
    total.textContent=query||selected.size?'Найдено '+results.length+' из '+places.length:'Мест на карте · '+places.length
    if(!results.length) total.textContent=query||selected.size?'Ничего не найдено':'На карте пока нет мест в этом списке'
    for(const place of results) {
      const link=add(list,'button')
      link.type='button'
      const info=add(link,'span','','placeInfo')
      add(info,'span',place.name)
      const tags=add(info,'span','','placeTags')
      for(const c of place.categories) badge(tags,c)
      add(link,'small','ID '+place.id+' →')
      link.onclick=()=>choosePlace(place.id,category)
    }
    list.scrollTop=0
  }
  input.oninput=renderList
  input.onkeydown=e=>{
    if(e.isComposing) return
    if(e.key==='Enter') list.firstElementChild?.click()
    if(e.key==='ArrowDown'){e.preventDefault();list.firstElementChild?.focus()}
  }
  renderList()
  placesDialog.showModal()
  input.focus()
}
