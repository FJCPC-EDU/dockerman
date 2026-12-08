import { useEffect, useState } from 'react'
import { api, getCsrf, qs } from '../api'
import { fmtBytes, notify } from '../lib'

type Entry={name:string;path:string;is_dir:boolean;size:number}
type Listing={root:string;path:string;entries:Entry[]}
export default function HostFiles(){const [path,setPath]=useState('');const [data,setData]=useState<Listing|null>(null);const [busy,setBusy]=useState(false)
 async function load(p=path){setBusy(true);try{const x=await api.get<Listing>(`/api/host/files${qs({path:p})}`);setData(x);setPath(p)}catch(e){notify(e instanceof Error?e.message:'读取失败','error')}finally{setBusy(false)}}
 useEffect(()=>{void load('')},[])
 async function upload(file:File){const form=new FormData();form.set('path',path);form.set('file',file,file.name);const r=await fetch('/api/host/files/upload',{method:'POST',credentials:'same-origin',headers:{'X-CSRF-Token':getCsrf()},body:form});if(!r.ok){const b=await r.json().catch(()=>({}));throw new Error(b.error||`上传失败 ${r.status}`)}notify(`上传完成：${file.name} (${fmtBytes(file.size)})`,'success');void load()}
 const parent=path.includes('/')?path.slice(0,path.lastIndexOf('/')):''
 return <div className="page-body"><div className="page-head"><div><h1>宿主机文件</h1><p className="text-muted">限定在 DockerMan 已挂载的 Compose 项目根目录内：{data?.root??'加载中…'}。宿主机其他目录未挂载。</p></div><label className="btn btn-primary">上传文件<input type="file" hidden disabled={busy} onChange={e=>{const f=e.target.files?.[0];if(f)void upload(f).catch(x=>notify(x.message,'error'));e.currentTarget.value=''}}/></label></div><section className="card-section"><div className="toolbar"><button className="btn btn-secondary" disabled={!path||busy} onClick={()=>void load(parent)}>上一级</button><span className="mono">/{path}</span></div><div className="table-scroll"><table className="table"><thead><tr><th>名称</th><th>类型</th><th>大小</th><th>操作</th></tr></thead><tbody>{data?.entries.map(x=><tr key={x.path}><td>{x.is_dir?<button className="text-button" onClick={()=>void load(x.path)}>{x.name}/</button>:x.name}</td><td>{x.is_dir?'目录':'文件'}</td><td>{x.is_dir?'—':fmtBytes(x.size)}</td><td>{x.is_dir?'—':<a className="btn btn-secondary" href={`/api/host/file?${new URLSearchParams({path:x.path})}`}>下载</a>}</td></tr>)}</tbody></table>{!data?.entries.length&&<p className="text-muted">{busy?'读取中…':'此目录为空'}</p>}</div></section></div>}
