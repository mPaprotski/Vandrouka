import {createOAuthAPI} from '../auth/oauth-api.ts';
import { createWalkApi } from '../walks/api.ts';
import { ApiError } from './errors.ts';
import { createQuestApi } from '../quests/api.ts';
import { routeMark } from '../walks/resultScreen.ts';
import { transientRead } from '../places/catalogReads.ts';
import { briefSummary } from '../places/presentation.ts';
import { getApiBaseUrl, parseApiBaseUrl } from '../config/api.ts';

export type City = { id: number; slug: string; name: string; center_lat: number; center_lon: number; timezone: string };
export type Category = { slug: string; name: string; places_count: number };
// Only fields consumed by the current mobile screens. Other server fields are ignored.
export type CatalogCover = { url: string; author: string; license: string; license_url: string; source_url: string; changes: string };
export type CuratedContent = { order: number; story: string; approach: string; sources: string[]; reviewed_on: string; field_verified: boolean; cover: CatalogCover };
export type Place = { content?: CuratedContent; id: number; slug: string; city: string; name: string; summary: string; address?: string; lat: number; lon: number; categories: string[] };
export type OpeningHours = { weekday: number; open_time: string; close_time: string };
export type OpeningException = { date: string; closed: boolean; open_time: string | null; close_time: string | null; note: string };
export type TicketPrice = { kind: string; amount: number; currency: string };
export type SourceLink = { kind: string; url: string; title: string };
export type PlaceDetails = Place & {
  editorial?: {story:string; website:string; schedule:string; price:string; hours_detail:string; price_detail:string};
  visit_minutes: number; hours_known: boolean; price_known: boolean; verified_at: string;
  opening_hours: OpeningHours[]; opening_exceptions: OpeningException[];
  prices: TicketPrice[]; links: SourceLink[];
};
export type AuthUser = {id: number; email: string; created_at: string};
export type AuthSession = {user: AuthUser; access_token: string; refresh_token: string; token_type: 'Bearer'; expires_at: string; refresh_expires_at: string};
export type Credentials = {email: string; password: string};
export type UploadedPhoto = {id:string; place_id:number; status:'ready'; mime_type:'image/jpeg'|'image/png'; size_bytes:number; width:number; height:number; created_at:string; ready_at:string};
export type LocalPhoto = {uri:string; width:number; height:number; size:number;file?:Blob};
export type VisitRejection='too_far'|'poor_accuracy'|'stale_location'|'future_location'|'inactive_place'|'photo_not_ready';
export type VisitInput={captured_at?:string;photo_id:string;walk_id?:string;location:{lat:number;lon:number;accuracy_m:number;observed_at:string}};
export type VisitOutcome={visit:{id:number;place_id:number;photo_id:string;status:'confirmed'|'rejected';created_at:string;captured_at?:string;confirmed_at?:string;rejection_code?:VisitRejection};xp_awarded:0|100;error?:{code:VisitRejection;message:string}};
const visitReasons:VisitRejection[]=['too_far','poor_accuracy','stale_location','future_location','inactive_place','photo_not_ready'];
export function decodeVisitOutcome(value:unknown):VisitOutcome{
 const r=object(value),v=object(r.visit),xp=integer(r.xp_awarded,0),photo=named(v.photo_id);
 if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(photo)||(xp!==0&&xp!==100))return invalid();
 const base={id:integer(v.id),place_id:integer(v.place_id),photo_id:photo,created_at:timestamp(v.created_at)};
 if(v.status==='confirmed'&&v.rejection_code===undefined&&r.error===undefined)return {visit:{...base,status:'confirmed',confirmed_at:timestamp(v.confirmed_at),...(v.captured_at===undefined?{}:{captured_at:timestamp(v.captured_at)})},xp_awarded:xp};
 if(v.status==='rejected'&&v.captured_at===undefined&&v.confirmed_at===undefined&&xp===0){
  const error=object(r.error),code=named(v.rejection_code) as VisitRejection;
  if(!visitReasons.includes(code)||error.code!==code)return invalid();
  return {visit:{...base,status:'rejected',rejection_code:code},xp_awarded:0,error:{code,message:named(error.message)}};
 }
 return invalid();
}
export type Progress={total_xp:number;level:number;level_start_xp:number;next_level_xp:number|null;xp_to_next_level:number|null};
export function decodeProgress(value:unknown):Progress{
 const p=object(value),xp=integer(p.total_xp,0),level=integer(p.level),start=integer(p.level_start_xp,0);
 if(level>10||start>xp)return invalid();
 if(level===10){if(p.next_level_xp!==null||p.xp_to_next_level!==null)return invalid();return {total_xp:xp,level,level_start_xp:start,next_level_xp:null,xp_to_next_level:null};}
 const next=integer(p.next_level_xp),remaining=integer(p.xp_to_next_level);
 if(next<=xp||remaining!==next-xp)return invalid();
 return {total_xp:xp,level,level_start_xp:start,next_level_xp:next,xp_to_next_level:remaining};
}
export type HistoryItem={id:number;place_id:number;place_name:string;place_active:boolean;timezone:string;created_at:string;captured_at?:string;confirmed_at:string;photo_id:string|null;xp_awarded:0|100};
export type HistoryPage={visits:HistoryItem[];next_cursor:string|null};
export function decodeHistoryPage(value:unknown):HistoryPage{
 const page=object(value),seen=new Set<number>();
 const visits=array(page.visits,value=>{
  const v=object(value),id=integer(v.id),xp=integer(v.xp_awarded,0),photo=v.photo_id;
  if(seen.has(id)||(xp!==0&&xp!==100)||(photo!==null&&(typeof photo!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(photo))))return invalid();seen.add(id);
  return {id,place_id:integer(v.place_id),place_name:named(v.place_name),place_active:boolean(v.place_active),timezone:named(v.timezone),created_at:timestamp(v.created_at),confirmed_at:timestamp(v.confirmed_at),...(v.captured_at===undefined?{}:{captured_at:timestamp(v.captured_at)}),photo_id:photo as string|null,xp_awarded:xp as 0|100};
 });
 if(visits.length>50)return invalid();
 const cursor=page.next_cursor===null?null:named(page.next_cursor);
 if(cursor!==null&&(!/^[A-Za-z0-9_-]{1,256}$/.test(cursor)||visits.length===0))return invalid();
 return {visits,next_cursor:cursor};
}
export type DiscoveryAchievement={code:string;name:string;target:number;progress:number;earned_at:string|null};
export type CollectionPlace={slug:string;name:string;place_id:number|null;available:boolean;visited:boolean};
export type DiscoveryCollection={code:string;name:string;city:string;total:number;visited:number;completed_at:string|null;places:CollectionPlace[]};
export type Exploration={discovered_places:number;achievements:DiscoveryAchievement[];collections:DiscoveryCollection[]};
export function decodeExploration(value:unknown):Exploration{
 const state=object(value),count=integer(state.discovered_places,0),codes=new Set<string>();
 const achievements=array(state.achievements,raw=>{
  const a=object(raw),code=named(a.code),target=integer(a.target),progress=integer(a.progress,0),earned=a.earned_at===null?null:timestamp(a.earned_at);
  if(codes.has(code)||progress!==Math.min(count,target)||(earned!==null)!==(count>=target))return invalid();codes.add(code);
  return {code,name:named(a.name),target,progress,earned_at:earned};
 });
 if(achievements.length!==3||achievements.some((a,i)=>a.code!==['first_discovery','five_discoveries','ten_discoveries'][i]||a.target!==[1,5,10][i]))return invalid();
 const collectionCodes=new Set<string>();
 const collections=array(state.collections,raw=>{
  const c=object(raw),code=named(c.code),total=integer(c.total),visited=integer(c.visited,0),seen=new Set<string>();
  const places=array(c.places,raw=>{const p=object(raw),slug=named(p.slug),id=p.place_id===null?null:integer(p.place_id),available=boolean(p.available),visited=boolean(p.visited);if(seen.has(slug)||(id===null&&(available||visited)))return invalid();seen.add(slug);return {slug,name:named(p.name),place_id:id,available,visited};});
  const completed=c.completed_at===null?null:timestamp(c.completed_at);
  if(collectionCodes.has(code)||places.length!==total||visited!==places.filter(p=>p.visited).length||(completed!==null)!==(visited===total))return invalid();collectionCodes.add(code);
  return {code,name:named(c.name),city:named(c.city),total,visited,completed_at:completed,places};
 });
 return {discovered_places:count,achievements,collections};
}
export type RequestOptions = { uploadKey?:string; signal?: AbortSignal; timeoutMs?: number };
export { ApiError } from './errors.ts';
export type { ErrorKind } from './errors.ts';

function invalid(): never { throw new ApiError('invalid_response', 'Сервер вернул данные в неожиданном формате.'); }
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid();
  return value as Record<string, unknown>;
}
function text(value: unknown): string { return typeof value === 'string' ? value : invalid(); }
function named(value: unknown): string { const result = text(value); return result.trim() ? result : invalid(); }
function number(value: unknown): number { return typeof value === 'number' && Number.isFinite(value) ? value : invalid(); }
function integer(value: unknown, minimum = 1): number {
  const result = number(value); return Number.isSafeInteger(result) && result >= minimum ? result : invalid();
}
function coordinate(value: unknown, limit: number): number { const result = number(value); return Math.abs(result) <= limit ? result : invalid(); }
function array<T>(value: unknown, decode: (item: unknown) => T): T[] { return Array.isArray(value) ? value.map(decode) : invalid(); }
function city(value: unknown): City {
  const v = object(value);
  return { id: integer(v.id), slug: named(v.slug), name: named(v.name), center_lat: coordinate(v.center_lat, 90), center_lon: coordinate(v.center_lon, 180), timezone: named(v.timezone) };
}
function category(value: unknown): Category {
  const v = object(value); return { slug: named(v.slug), name: named(v.name), places_count: integer(v.places_count, 0) };
}
function content(value: unknown): CuratedContent {
  const c = object(value), cover = object(c.cover);
  const imageURL = named(cover.url);
  if (!/^\/catalog-media\/[a-z0-9-]+\.(jpg|png)\?v=[a-f0-9]{12}$/.test(imageURL)) return invalid();
  const https = (value: unknown) => { const result = named(value); try { const url = new URL(result); return url.protocol === 'https:' && !url.username && !url.password ? result : invalid(); } catch { return invalid(); } };
  return { order: integer(c.order), story: named(c.story), approach: named(c.approach), sources: array(c.sources, https), reviewed_on: named(c.reviewed_on), field_verified: boolean(c.field_verified),
    cover: { url: imageURL, author: named(cover.author), license: named(cover.license), license_url: https(cover.license_url), source_url: https(cover.source_url), changes: named(cover.changes) } };
}
function place(value: unknown): Place {
  const v = object(value);
  return { ...(v.content === undefined ? {} : { content: content(v.content) }), id: integer(v.id), slug: named(v.slug), city: named(v.city), name: named(v.name), summary: briefSummary(text(v.summary)), ...(v.address === undefined ? {} : { address: text(v.address) }), lat: coordinate(v.lat, 90), lon: coordinate(v.lon, 180), categories: array(v.categories, named) };
}
function boolean(value: unknown): boolean { return typeof value === 'boolean' ? value : invalid(); }
function clock(value: unknown): string {
  const result = text(value); return /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$|^24:00$/.test(result) ? result : invalid();
}
function details(value: unknown): PlaceDetails {
  const v = object(value);
  const e = v.editorial == null ? undefined : object(v.editorial);
  const editorial = e && {
    story: text(e.story), website: text(e.website), schedule: text(e.schedule), price: text(e.price),
    hours_detail: text(e.hours_detail), price_detail: text(e.price_detail),
  };
  return { ...place(value), ...(editorial ? {editorial} : {}), visit_minutes: integer(v.visit_minutes, 0), hours_known: boolean(v.hours_known), price_known: boolean(v.price_known), verified_at: text(v.verified_at),
    opening_hours: array(v.opening_hours, entry => {
      const h = object(entry), weekday = integer(h.weekday, 0);
      if (weekday > 6) return invalid();
      return { weekday, open_time: clock(h.open_time), close_time: clock(h.close_time) };
    }),
    opening_exceptions: array(v.opening_exceptions, entry => {
      const e = object(entry), date = text(e.date);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date))) return invalid();
      return { date, closed: boolean(e.closed), open_time: e.open_time === null ? null : clock(e.open_time), close_time: e.close_time === null ? null : clock(e.close_time), note: text(e.note) };
    }),
    prices: array(v.prices, entry => {
      const p = object(entry), amount = number(p.amount);
      if (amount < 0) return invalid();
      return { kind: named(p.kind), amount, currency: named(p.currency) };
    }),
    links: array(v.links, entry => { const l = object(entry); return { kind: named(l.kind), url: named(l.url), title: text(l.title) }; }),
  };
}
function slug(value: string): string {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) || value.length > 100) throw new ApiError('invalid_request', 'Некорректный идентификатор города или категории.');
  return value;
}

function timestamp(value: unknown): string {
 const result = named(value);return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(result) && Number.isFinite(Date.parse(result)) ? result : invalid();
}
export function decodeAuthUser(value: unknown): AuthUser {
 const user=object(value);return {id:integer(user.id),email:named(user.email),created_at:timestamp(user.created_at)};
}
export function decodeAuthSession(value: unknown): AuthSession {
 const session=object(value);
 const token=(value:unknown)=>{const result=named(value);return /^[A-Za-z0-9_-]{43}$/.test(result)?result:invalid();};
 if(session.token_type!=='Bearer')return invalid();
 const expires=timestamp(session.expires_at),refreshExpires=timestamp(session.refresh_expires_at);
 if(Date.parse(expires)>Date.parse(refreshExpires))return invalid();
 return {user:decodeAuthUser(session.user),access_token:token(session.access_token),refresh_token:token(session.refresh_token),token_type:'Bearer',expires_at:expires,refresh_expires_at:refreshExpires};
}
export function decodeUploadedPhoto(value:unknown):UploadedPhoto {
 const p=object(value),id=named(p.id),width=integer(p.width),height=integer(p.height),size=integer(p.size_bytes);
 if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)||p.status!=='ready'||(p.mime_type!=='image/jpeg'&&p.mime_type!=='image/png')||size>10*1024*1024||width>8192||height>8192||width*height>20000000)return invalid();
 return {id,place_id:integer(p.place_id),status:'ready',mime_type:p.mime_type,size_bytes:size,width,height,created_at:timestamp(p.created_at),ready_at:timestamp(p.ready_at)};
}
function credentials(input: Credentials): Credentials {
 const email=input.email.trim();const length=[...input.password].length;
 if(!email||email.length>254||length<8||length>128)throw new ApiError('invalid_request','Введите email и пароль длиной 8–128 символов.');
 return {email,password:input.password};
}
export type TransportOptions = {
  method?: 'POST' | 'PUT' | 'PATCH' | 'DELETE'; body?: unknown; form?: FormData;
  accessToken?: string; idempotencyKey?: string; acceptStatus?: number; binary?: boolean;
};
export type ApiRequest = <T>(path: string, decode: (value: unknown, status: number, retryAfterMs?: number) => T, options?: RequestOptions, transport?: TransportOptions) => Promise<T>;

function retryDelay(value:string|null):number|undefined {
  if (!value) return undefined;
  const ms = /^\d+$/.test(value) ? Number(value)*1000 :
    value.endsWith(' GMT') ? Date.parse(value)-Date.now() : NaN;
  return ms>0 && Number.isSafeInteger(Date.now()+ms) ? ms : undefined;
}

export function createApiClient(options: { baseUrl?: string; fetcher?: typeof fetch; timeoutMs?: number } = {}) {
  async function request<T>(path: string, decode: (value: unknown, status:number, retryAfterMs?:number) => T, requestOptions: RequestOptions = {}, transport: TransportOptions = {}): Promise<T> {
    const base = options.baseUrl === undefined ? getApiBaseUrl() : parseApiBaseUrl(options.baseUrl);
    const timeoutMs = requestOptions.timeoutMs ?? options.timeoutMs ?? 10000;
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new ApiError('invalid_request', 'Некорректное время ожидания запроса.');
    const controller = new AbortController();
    let timedOut = false;
    let requestId: string | undefined;
    let status: number | undefined;
    let rejectAbort: (error: ApiError) => void = () => {};
    const interrupted = new Promise<never>((_, reject) => { rejectAbort = reject; });
    const abort = () => {
      controller.abort();
      rejectAbort(new ApiError(timedOut ? 'timeout' : 'cancelled', timedOut ? 'Сервер не ответил вовремя. Попробуйте ещё раз.' : 'Запрос отменён.', { requestId, status }));
    };
    requestOptions.signal?.addEventListener('abort', abort);
    const timer = setTimeout(() => { timedOut = true; abort(); }, timeoutMs);
    const work = async () => {
      if (requestOptions.signal?.aborted) {
        throw new ApiError('cancelled', 'Запрос отменён.');
      }
      const headers: Record<string,string> = {Accept:'application/json'};
      if(transport.body!==undefined)headers['Content-Type']='application/json';
      if(transport.accessToken){if(!/^[A-Za-z0-9_-]{43}$/.test(transport.accessToken))throw new ApiError('invalid_request','Некорректная сессия.');headers.Authorization=`Bearer ${transport.accessToken}`;}
      if(transport.idempotencyKey)headers['Idempotency-Key']=transport.idempotencyKey;
      if(transport.binary)headers['Cache-Control']='no-store';
      const response = await (options.fetcher ?? fetch)(base + path, {signal:controller.signal,headers,method:transport.method,body:transport.form??(transport.body===undefined?undefined:JSON.stringify(transport.body)),...(transport.binary?{cache:'no-store',redirect:'error'}:{})});
      requestId = response.headers.get('X-Request-ID') ?? undefined;
      status = response.status;
      if (status === 200 && path.startsWith('/v1/routes/jobs/')) routeMark('response');
      if(response.ok&&transport.binary){
       const mime=response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
       if(mime!=='image/jpeg'&&mime!=='image/png')return invalid();
       const length=response.headers.get('Content-Length');if(length!==null&&(!/^\d+$/.test(length)||Number(length)>10*1024*1024))return invalid();
       const blob=await response.blob();if(blob.size<1||blob.size>10*1024*1024)return invalid();return decode(blob,response.status);
      }
      let data: unknown;
      try { data = response.status===204?undefined:await response.json(); } catch {
        if (response.ok) return invalid();
      }
      if (!response.ok && response.status!==transport.acceptStatus) {
        let code: string | undefined;
        let message = response.status === 404 ? 'Место или город не найдены.' : 'Не удалось получить данные с сервера. Попробуйте ещё раз.';
        if (data && typeof data === 'object' && 'error' in data) {
          const detail = (data as { error: unknown }).error;
          if (detail && typeof detail === 'object') {
            if ('code' in detail && typeof detail.code === 'string') code = detail.code;
            if ('message' in detail && typeof detail.message === 'string' && detail.message.trim()) message = detail.message;
          }
        }
        const retryAfterMs = retryDelay(response.headers.get('Retry-After'));
        throw new ApiError('http', message, { status, code, requestId, retryAfterMs });
      }
      return decode(data,response.status,response.status===202 ? retryDelay(response.headers.get('Retry-After')) : undefined);
    };
    try {
      return await Promise.race([work(), interrupted]);
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.kind === 'invalid_response') throw new ApiError(error.kind, error.message, { requestId, status });
        throw error;
      }
      throw new ApiError('network', 'Нет связи с сервером. Проверьте подключение и попробуйте ещё раз.', { requestId, status });
    } finally {
      clearTimeout(timer);
      requestOptions.signal?.removeEventListener('abort', abort);
    }
  }
  return {
    syncManifest: (accessToken:string,signal:AbortSignal)=>request('/v1/me/sync',value=>{
      const data=value as {visits:string;routes:string;walks:Record<string,string>};
      const stamp=(v:unknown)=>typeof v==='string'&&/^[0-9a-f]{32}$/.test(v);
      if(!stamp(data?.visits)||!stamp(data.routes)||!data.walks||typeof data.walks!=='object'||
         Array.isArray(data.walks)||!Object.values(data.walks).every(stamp))return invalid();
      return data;
    },{signal},{accessToken}),
    oauth: createOAuthAPI(request,options.baseUrl === undefined ? getApiBaseUrl() : parseApiBaseUrl(options.baseUrl)),
    quests: createQuestApi(request),
    walks: createWalkApi(request),
    getExploration:(accessToken:string,o?:RequestOptions)=>request('/v1/me/exploration?collections=categories',decodeExploration,o,{accessToken}),
    deleteAccount:(password:string,accessToken:string,o?:RequestOptions)=>request('/v1/me',()=>undefined,o,{method:'DELETE',body:{password},accessToken}),
    hideVisit:(id:number,accessToken:string,o?:RequestOptions)=>{
      if(!Number.isSafeInteger(id)||id<1)throw new ApiError('invalid_request','Некорректное посещение.');
      return request(`/v1/users/me/visits/${id}`,()=>undefined,o,{method:'DELETE',accessToken});
    },
    listHistory:(accessToken:string,cursor?:string,o?:RequestOptions)=>{
      if(cursor!==undefined&&!/^[A-Za-z0-9_-]{1,256}$/.test(cursor))throw new ApiError('invalid_request','Некорректная страница истории.');
      return request(`/v1/users/me/visits${cursor?'?cursor='+encodeURIComponent(cursor):''}`,decodeHistoryPage,o,{accessToken});
    },
    getPrivatePhoto:(photoId:string,accessToken:string,o?:RequestOptions)=>{
      if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(photoId))throw new ApiError('invalid_request','Некорректная фотография.');
      return request(`/v1/visits/photos/${photoId}`,value=>{if(!(value instanceof Blob))return invalid();return value;},o,{accessToken,binary:true});
    },
    getProgress:(accessToken:string,o?:RequestOptions)=>request('/v1/me/progress',decodeProgress,o,{accessToken}),
    confirmVisit:(placeId:number,key:string,input:VisitInput,accessToken:string,o?:RequestOptions)=>{
      const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
      const l=input.location;
      if(!Number.isSafeInteger(placeId)||placeId<1||!uuid.test(key)||!uuid.test(input.photo_id)||(input.walk_id!==undefined&&!uuid.test(input.walk_id))||!Number.isFinite(l.lat)||Math.abs(l.lat)>90||!Number.isFinite(l.lon)||Math.abs(l.lon)>180||!Number.isFinite(l.accuracy_m)||l.accuracy_m<0||!Number.isFinite(Date.parse(l.observed_at)))throw new ApiError('invalid_request','Некорректные параметры посещения.');
      const body={photo_id:input.photo_id,...(input.captured_at?{captured_at:input.captured_at}:{}),...(input.walk_id?{walk_id:input.walk_id}:{}),location:{lat:l.lat,lon:l.lon,accuracy_m:l.accuracy_m,observed_at:l.observed_at}};
      return request(`/v1/places/${placeId}/visits`,(value,status)=>{const result=decodeVisitOutcome(value);if(![200,201,422].includes(status)||(status===422)!==(result.visit.status==='rejected'))return invalid();if(result.visit.place_id!==placeId||result.visit.photo_id.toLowerCase()!==input.photo_id.toLowerCase())return invalid();return result;},o,{method:'POST',body,accessToken,idempotencyKey:key,acceptStatus:422});
    },
    uploadPhoto:(placeId:number,photo:LocalPhoto,accessToken:string,o:RequestOptions={})=>{
      if(!Number.isSafeInteger(placeId)||placeId<1||!photo.uri.startsWith('file://')||!Number.isSafeInteger(photo.size)||photo.size<1||photo.size>10*1024*1024||!Number.isSafeInteger(photo.width)||!Number.isSafeInteger(photo.height)||photo.width<1||photo.height<1||photo.width>8192||photo.height>8192||photo.width*photo.height>20000000)throw new ApiError('invalid_request','Снимок недоступен или превышает допустимый размер. Сделайте другой.');
      const form=new FormData();form.append('place_id',String(placeId));
      // Native camera supplies an Expo File for SDK 58 fetch; Node harness uses URI descriptors.
      form.append('file',photo.file??({uri:photo.uri,type:'image/jpeg',name:'visit.jpg'} as unknown as Blob));
      return request('/v1/visits/photo-upload',value=>{const result=decodeUploadedPhoto(value);if(result.place_id!==placeId)return invalid();return result;},{...o,timeoutMs:o.timeoutMs??60000},{method:'POST',form,accessToken,idempotencyKey:o.uploadKey});
    },
    discardPhoto:(photoId:string,accessToken:string,o?:RequestOptions)=>{
      if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(photoId))throw new ApiError('invalid_request','Некорректная фотография.');
      return request(`/v1/visits/photos/${photoId}?unconfirmed_only=true`,()=>undefined,o,{method:'DELETE',accessToken});
    },
    deletePhoto:(photoId:string,accessToken:string,o?:RequestOptions)=>{
      if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(photoId))throw new ApiError('invalid_request','Некорректная фотография.');
      return request(`/v1/visits/photos/${photoId}`,()=>undefined,o,{method:'DELETE',accessToken});
    },
    register: (input:Credentials,o?:RequestOptions)=>request('/v1/auth/register',decodeAuthSession,o,{method:'POST',body:credentials(input)}),
    login: (input:Credentials,o?:RequestOptions)=>request('/v1/auth/login',decodeAuthSession,o,{method:'POST',body:credentials(input)}),
    refresh: (refreshToken:string,o?:RequestOptions)=>request('/v1/auth/refresh',decodeAuthSession,o,{method:'POST',body:{refresh_token:refreshToken}}),
    logout: (refreshToken:string,o?:RequestOptions)=>request('/v1/auth/logout',()=>undefined,o,{method:'POST',body:{refresh_token:refreshToken}}),
    me: (accessToken:string,o?:RequestOptions)=>request('/v1/me',value=>decodeAuthUser(object(value).user),o,{accessToken}),
    health: (o?: RequestOptions) => request('/health', value => {
      const body = object(value);
      if (body.status !== 'ok') return invalid();
      // Older servers only return status. Never reject a visit by device time alone.
      if (body.server_time === undefined) return { status: 'ok' as const };
      const serverTime = Date.parse(text(body.server_time));
      if (!Number.isFinite(serverTime)) return invalid();
      return { status: 'ok' as const, serverTime };
    }, o),
    listCities: (o?: RequestOptions) => request('/v1/cities', value => array(object(value).cities, city), o),
    listCategories: (citySlug: string, o?: RequestOptions) => request(`/v1/cities/${slug(citySlug)}/categories`, value => array(object(value).categories, category), o),
    catalogVersion:(signal:AbortSignal)=>request('/v1/cities/minsk/catalog-version',named,{signal,timeoutMs:8000}),
    listPlaces: (citySlug: string, filters: { category?: string; query?: string } = {}, o?: RequestOptions) => {
      const query = new URLSearchParams();
      if (filters.category) query.set('category', slug(filters.category));
      if (filters.query) query.set('q', filters.query);
      const suffix = query.toString();
      return request(`/v1/cities/${slug(citySlug)}/places${suffix ? `?${suffix}` : ''}`, value => array(object(value).places, place), o);
    },
    getPlace: (id: string, o?: RequestOptions) => {
      if (!/^[1-9][0-9]*$/.test(id) || !Number.isSafeInteger(Number(id))) return Promise.reject(new ApiError('invalid_request', 'Некорректная ссылка на место.'));
      const read = () => request(`/v1/places/${id}`, value => {
        const result = details(value);
        if (result.id !== Number(id)) return invalid();
        return result;
      }, o);
      return read().catch(error => {
        // A caller-specified timeout is a hard budget (including list previews).
        if (o?.timeoutMs !== undefined || o?.signal?.aborted || !transientRead(error)) throw error;
        return read();
      });
    },
  };
}

export const api = createApiClient();
