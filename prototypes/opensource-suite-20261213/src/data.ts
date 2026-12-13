import logo from '../../../src/renderer/assets/xinying-logo.svg';
import hero from '../../graphite-studio-20261213/assets/home-logo-transparent.png';
import demoVideo from './assets/preview.webm';
import demoAudio from './assets/preview.wav';
export {logo,hero,demoVideo,demoAudio};
const photo=(id:string,w=1200)=>`https://images.unsplash.com/${id}?auto=format&fit=crop&w=${w}&q=86`;
export const images={coast:photo('photo-1475924156734-496f6cac6ec1'),portrait:photo('photo-1534528741775-53994a69daeb',750),forest:photo('photo-1441974231531-c6227db76b6e'),mountain:photo('photo-1501785888041-af3ef285b470'),fashion:photo('photo-1515886657613-9f3515b0c78f',750),perfume:photo('photo-1541643600914-78b084683601',850),field:photo('photo-1500530855697-b586d89ba3ee'),film:photo('photo-1440404653325-ab127d49abc1')};
export const PROMPT='傍晚的海岸，暖色余晖映在海面。参考人物自然走向沙滩，头发与衣角被海风轻轻吹动。镜头以 50mm 中焦跟随，从侧后方缓慢推进，随后平滑转向人物侧脸。焦点始终落在人物，远处浪花保持柔和虚化。最后停在人物望向海面的瞬间，画面安静、通透，肤色自然。不添加文字，不使用夸张转场。';
export type View='home'|'director'|'workbench'|'results'|'projects'|'portraits'|'jobs'|'extensions'|'settings'|'platform'|'image'|'video'|'audio';
export const viewLabels:Record<View,string>={home:'总览',director:'AI 导演',workbench:'生成工作台',results:'结果库',projects:'空间与项目',portraits:'虚拟人像',jobs:'任务队列',extensions:'扩展',settings:'设置',platform:'原网页模式',image:'图片预览',video:'视频预览',audio:'音频试听'};
export type RefItem={id:string;label:string;name:string;src?:string;kind:'image'|'audio'|'video'};
export const initialRefs:RefItem[]=[{id:'sea',label:'@图1',name:'海岸参考.jpg',src:images.coast,kind:'image'},{id:'person',label:'@图2',name:'人物参考.jpg',src:images.portrait,kind:'image'},{id:'sound',label:'@音频1',name:'海风氛围.wav',kind:'audio'}];
export const results=[
 {id:'1',title:'山海之间 · 旅行短片',src:images.coast,kind:'video',quality:'4K',dimensions:'3840 × 2160',source:'AI 导演',time:'今天 14:32',owner:'我',duration:'12 秒'},
 {id:'2',title:'人物与光 · 造型探索',src:images.portrait,kind:'image',quality:'2048 × 2048',dimensions:'2048 × 2048',source:'复用编辑',time:'今天 14:15',owner:'我',duration:''},
 {id:'3',title:'雾境 · 森林的呼吸',src:images.forest,kind:'video',quality:'样片',dimensions:'1280 × 720',source:'工作台',time:'今天 13:56',owner:'Jin',duration:'8 秒'},
 {id:'4',title:'产品视觉 · 微光',src:images.perfume,kind:'image',quality:'4096 × 4096',dimensions:'4096 × 4096',source:'AI 导演',time:'今天 13:10',owner:'我',duration:''},
 {id:'5',title:'山野 · 慢下来的一刻',src:images.mountain,kind:'video',quality:'1080P',dimensions:'1920 × 1080',source:'复用编辑',time:'今天 12:48',owner:'Mia',duration:'12 秒'},
 {id:'6',title:'夏日穿搭 · 风的形状',src:images.fashion,kind:'image',quality:'2048 × 3072',dimensions:'2048 × 3072',source:'工作台',time:'今天 11:32',owner:'我',duration:''},
 {id:'7',title:'清晨练习 · 远处的光',src:images.field,kind:'video',quality:'720P',dimensions:'1280 × 720',source:'AI 导演',time:'昨天 18:02',owner:'我',duration:'5 秒'},
 {id:'8',title:'光影故事 · 第一章',src:images.film,kind:'video',quality:'4K',dimensions:'3840 × 2160',source:'工作台',time:'昨天 16:20',owner:'Jin',duration:'8 秒'},
];
export const projectItems=[['山海品牌企划',images.coast,'4 个对话','刚刚'],['雾境 · 香氛视觉',images.forest,'6 个对话','今天'],['人物与光',images.portrait,'3 个对话','昨天'],['山野旅行日记',images.mountain,'2 个对话','12 月 11 日'],['产品视觉研究',images.perfume,'5 个对话','12 月 10 日'],['夏日造型手册',images.fashion,'4 个对话','12 月 9 日'],['清晨的练习',images.field,'2 个对话','12 月 8 日'],['光影档案',images.film,'8 个对话','12 月 6 日']];
