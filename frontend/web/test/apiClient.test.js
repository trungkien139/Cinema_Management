import test from "node:test";
import assert from "node:assert/strict";
import { AxiosError } from "axios";
import * as client from "../src/services/apiClientFixed.js";
import * as compatibility from "../src/services/apiClient.js";

test("shared clients serialize refreshes and stop retrying after a second 401", async () => {
  const storage = new Map();
  globalThis.localStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  };
  const originalBookingAdapter = client.bookingApi.defaults.adapter;
  const originalAuthAdapter = client.authApi.defaults.adapter;
  try {
    assert.equal(compatibility.bookingApi, client.bookingApi);
    assert.equal(compatibility.authApi, client.authApi);
    client.setAuthSession({ id: "test" }, "old-access", "refresh");
    let refreshes = 0;
    let requests = 0;
    let alwaysUnauthorized = false;
    const response = (config, status, data) => ({ config, status, data, headers: {}, statusText: String(status) });
    client.authApi.defaults.adapter = async (config) => {
      refreshes += 1;
      await new Promise((resolve) => setTimeout(resolve, 10));
      return response(config, 200, { user: { id: "test" }, accessToken: "new-access", refreshToken: "new-refresh" });
    };
    client.bookingApi.defaults.adapter = async (config) => {
      requests += 1;
      if (alwaysUnauthorized || !config._retry) {
        throw new AxiosError("Unauthorized", "ERR_BAD_REQUEST", config, null, response(config, 401, {}));
      }
      return response(config, 200, { ok: true });
    };
    const results = await Promise.all(Array.from({ length: 20 }, () => client.bookingApi.get("/")));
    assert.ok(results.every((result) => result.data.ok));
    assert.equal(refreshes, 1);
    assert.equal(requests, 40);
    alwaysUnauthorized = true;
    requests = 0;
    await assert.rejects(client.bookingApi.get("/"), /Unauthorized/);
    assert.equal(requests, 2);
    assert.equal(refreshes, 2);
  } finally {
    client.bookingApi.defaults.adapter = originalBookingAdapter;
    client.authApi.defaults.adapter = originalAuthAdapter;
    delete globalThis.localStorage;
  }
});

test('Auth, Catalog and Booking share one refresh and never refresh a failed refresh request', async () => {
  const storage=new Map();
  globalThis.localStorage={getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value),removeItem:key=>storage.delete(key)};
  const clients=[client.authApi,client.catalogApi,client.bookingApi],adapters=clients.map(api=>api.defaults.adapter);
  let refreshes=0,failRefresh=false;
  client.setAuthSession({id:'shared'},'old','refresh');
  const response=(config,status,data)=>({config,status,data,headers:{},statusText:String(status)});
  for(const api of clients)api.defaults.adapter=async config=>{
    if(api===client.authApi && config.url==='/refresh'){
      refreshes++;
      await new Promise(resolve=>setTimeout(resolve,10));
      if(failRefresh)throw new AxiosError('Unauthorized','ERR_BAD_REQUEST',config,null,response(config,401,{}));
      return response(config,200,{user:{id:'shared'},accessToken:'new',refreshToken:'replacement'});
    }
    if(!config._retry)throw new AxiosError('Unauthorized','ERR_BAD_REQUEST',config,null,response(config,401,{}));
    return response(config,200,{ok:true});
  };
  try{
    const results=await Promise.all(clients.map(api=>api.get('/protected')));
    assert.ok(results.every(result=>result.data.ok));assert.equal(refreshes,1);
    failRefresh=true;
    await assert.rejects(client.authApi.get('/me'),/Unauthorized/);
    assert.equal(refreshes,2);assert.equal(client.getRefreshToken(),'');
  }finally{clients.forEach((api,index)=>{api.defaults.adapter=adapters[index];});delete globalThis.localStorage;}
});
