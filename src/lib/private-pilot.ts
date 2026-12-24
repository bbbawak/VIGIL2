/** This release is a single trusted operator pilot, not a public multi-tenant app.
 * Public launch must not be enabled by setting an environment flag. */
export function pilotConfigured(){
 if(process.env.SPORT_VIGIL_PRIVATE_PILOT!=="enabled"||(process.env.VIGIL_OPERATOR_TOKEN?.trim().length??0)<32)return false;
 if(process.env.SPORT_VIGIL_PUBLIC_RELEASE==="enabled")return false;
 const origin=process.env.SPORT_VIGIL_PUBLIC_ORIGIN;
 if(origin){try{const url=new URL(origin);if(!["http:","https:"].includes(url.protocol)||!["localhost","127.0.0.1","[::1]"].includes(url.hostname)||url.username||url.password)return false;}catch{return false;}}
 return true;
}
