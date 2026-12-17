#ifndef MQTT_MENUBAR_WIRE_H
#define MQTT_MENUBAR_WIRE_H
#include <stdint.h>
#include <stddef.h>
#include <string.h>
#define MQ_LIMIT (2u*1024u*1024u)
#define MQ_OUT 32768
typedef struct { uint8_t bytes[MQ_OUT]; size_t size; } MQPacket;
typedef struct {
    uint8_t type, code, retained;
    uint16_t id;
    const uint8_t *payload, *topic;
    size_t topic_len;
    size_t length, consumed;
} MQEvent;
static int mq_string(MQPacket *p,const char *s) {
    size_t n=strlen(s);
    if(n>65535 || n+2>MQ_OUT-p->size) return 0;
    p->bytes[p->size++]=(uint8_t)(n>>8);
    p->bytes[p->size++]=(uint8_t)n;
    memcpy(p->bytes+p->size,s,n);
    p->size+=n;
    return 1;
}
static int mq_finish(MQPacket *p,uint8_t kind) {
    size_t n=p->size-5, i=1;
    p->bytes[0]=kind;
    do {
        uint8_t digit=n%128;
        n/=128;
        p->bytes[i++]=digit|(n?128:0);
    } while(n);
    memmove(p->bytes+i,p->bytes+5,p->size-5);
    p->size=p->size-5+i;
    return 1;
}
static int mq_connect(MQPacket *p,const char *client,const char *user,const char *password) {
    if(!*client || (*password && !*user)) return 0;
    p->size=5;
    if(!mq_string(p,"MQTT")) return 0;
    p->bytes[p->size++]=4;
    p->bytes[p->size++]=2|(*user?128:0)|(*password?64:0);
    p->bytes[p->size++]=0;
    p->bytes[p->size++]=45;
    if(!mq_string(p,client) || (*user && !mq_string(p,user)) ||
       (*password && !mq_string(p,password))) return 0;
    return mq_finish(p,0x10);
}
static int mq_subscribe(MQPacket *p,const char *const *filters,size_t count) {
    if(!count || count>13) return 0;
    p->size=5;
    p->bytes[p->size++]=0;
    p->bytes[p->size++]=1;
    for(size_t i=0;i<count;i++) {
        const char *f=filters[i];
        if(!f || !*f || strchr(f,'+')) return 0;
        const char *h=strchr(f,'#');
        if(h && (h[1] || (h!=f && h[-1]!='/'))) return 0;
        if(!mq_string(p,f) || p->size==MQ_OUT) return 0;
        p->bytes[p->size++]=0;
    }
    return mq_finish(p,0x82);
}
static uint16_t mq_u16(const uint8_t *b) { return (uint16_t)((b[0]<<8)|b[1]); }
// Returns 1 for a packet, 0 for an incomplete frame or -1 for invalid input.
// The payload points into the caller's buffer and must be copied before reuse.
static int mq_read(const uint8_t *b,size_t n,MQEvent *e) {
    if(n<2) return 0;
    size_t offset=1,len=0,mult=1;
    for(;;) {
        if(offset>=n) return 0;
        uint8_t v=b[offset++];
        len+=(v&127)*mult;
        if(len>MQ_LIMIT) return -1;
        if(!(v&128)) break;
        if(offset==5) return -1;
        mult*=128;
    }
    if(n-offset<len) return 0;
    const uint8_t *s=b+offset;
    memset(e,0,sizeof(*e));
    e->type=b[0]>>4;
    e->consumed=offset+len;
    if(b[0]==0x20 && len==2 && s[0]==0) e->code=s[1];
    else if(b[0]==0x90 && len>=3 && len<=15 && mq_u16(s)==1) {
        e->payload=s+2;
        e->length=len-2;
        for(size_t i=0;i<e->length;i++) if(e->payload[i]!=0 && e->payload[i]!=128) return -1;
    }
    else if(b[0]==0xd0 && !len) return 1;
    else if(e->type==3 && len>=2) {
        unsigned qos=(b[0]>>1)&3;
        size_t t=mq_u16(s);
        if(qos>1 || !t || len<2+t+2*qos || memchr(s+2,0,t)) return -1;
        e->topic=s+2; e->topic_len=t;
        if(qos && !(e->id=mq_u16(s+2+t))) return -1;
        e->retained=b[0]&1;
        e->payload=s+2+t+2*qos;
        e->length=len-(2+t+2*qos);
    } else return -1;
    return 1;
}
#endif
