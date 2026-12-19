import {useEffect,useState} from 'react';import Landing from './pages/Landing';import Dashboard from './pages/Dashboard';
export default function App(){const [h,setH]=useState(location.hash);
useEffect(()=>{const f=()=>{setH(location.hash);scrollTo(0,0)};addEventListener('hashchange',f);return()=>removeEventListener('hashchange',f)},[]);
return h.startsWith('#/dashboard')?<Dashboard/>:<Landing/>}
