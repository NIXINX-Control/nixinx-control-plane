type ServerTimestamp = {seconds:number;nanoseconds:number};

export function isCorporateDecisionVersion(value:unknown):value is string{
 return typeof value==="string" && /^\d{12}:\d{9}$/.test(value);
}

// Keep Firestore precision: Date/toMillis would collapse distinct decisions.
export function corporateDecisionVersion(timestamp:ServerTimestamp):string{
 if(!Number.isInteger(timestamp.seconds)||timestamp.seconds<0||timestamp.seconds>999_999_999_999||
    !Number.isInteger(timestamp.nanoseconds)||timestamp.nanoseconds<0||timestamp.nanoseconds>999_999_999)
  throw Error("INVALID_DECISION_TIME");
 return String(timestamp.seconds).padStart(12,"0")+":"+String(timestamp.nanoseconds).padStart(9,"0");
}

export function shouldApplyCorporateDecision(
 current:Record<string,unknown>|undefined,
 incoming:{decisionVersion:string;active:boolean}
):boolean{
 if(!isCorporateDecisionVersion(incoming.decisionVersion))throw Error("INVALID_DECISION_VERSION");
 if(!current||current.decisionVersion===undefined)return true;
 if(!isCorporateDecisionVersion(current.decisionVersion))throw Error("INVALID_STORED_DECISION_VERSION");
 if(incoming.decisionVersion!==current.decisionVersion)return incoming.decisionVersion>current.decisionVersion;
 // Replays never extend an existing lease; a denial wins a simultaneous grant.
 return incoming.active===false && current.active!==false;
}
