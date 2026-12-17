#include "../source/mqtt.h"
#include <assert.h>
#include <stdio.h>
int main(void) {
    MQEvent e;
    MQPacket p;
    assert(mq_connect(&p,"test","u","p"));
    const uint8_t hello[]={16,22,0,4,'M','Q','T','T',4,194,0,45,0,4,'t','e','s','t',0,1,'u',0,1,'p'};
    assert(p.size==sizeof hello && !memcmp(p.bytes,hello,p.size));
    assert(!mq_connect(&p,"test","","p"));
    assert(mq_connect(&p,"MQTTMenu","","") && p.bytes[9]==2);
    const char *filters[]={"a/b","/c","#"};
    assert(mq_subscribe(&p,filters,3));
    const uint8_t sub[]={130,17,0,1,0,3,'a','/','b',0,0,2,'/','c',0,0,1,'#',0};
    assert(p.size==sizeof sub && !memcmp(p.bytes,sub,p.size));
    const char *invalid[]={"a/#/b"};
    assert(!mq_subscribe(&p,invalid,1));
    const char *full[13]={"a","b","c","d","e","f","g","h","i","j","k","l","$SYS/#"};
    assert(mq_subscribe(&p,full,13) && !mq_subscribe(&p,full,14));
    const uint8_t stream[]={32,2,0,0,144,5,0,1,0,128,0,51,9,0,3,'a','/','b',0,9,'4','2',
                            48,6,0,2,'/','c','O','N',208,0};
    size_t i=0;
    int types[]={2,9,3,3,13};
    for(unsigned j=0;j<5;j++){
        assert(mq_read(stream+i,sizeof stream-i,&e)==1 && e.type==types[j]);
        if(j==1)assert(e.length==3&&e.payload[1]==128&&e.payload[2]==0);
        if(j==2)assert(e.retained&&e.id==9&&e.topic_len==3&&!memcmp(e.topic,"a/b",3)&&!memcmp(e.payload,"42",2));
        if(j==3)assert(!e.retained&&e.topic_len==2&&!memcmp(e.topic,"/c",2)&&!memcmp(e.payload,"ON",2));
        i+=e.consumed;
    }
    assert(i==sizeof stream);
    const uint8_t bad[]={48,255,255,255,255},trunc[]={48,2,0,9},badAck[]={144,3,0,1,9};
    assert(mq_read(bad,sizeof bad,&e)==-1);
    assert(mq_read(trunc,sizeof trunc,&e)==-1);
    assert(mq_read(badAck,sizeof badAck,&e)==-1);
    p.size=5;
    assert(mq_string(&p,"weather/station"));
    memset(p.bytes+p.size,'1',18000);p.size+=18000;
    mq_finish(&p,49);
    for(i=0;i<p.size;i++) assert(mq_read(p.bytes,i,&e)==0);
    assert(mq_read(p.bytes,p.size,&e)==1&&e.length==18000&&e.retained);
    puts("MQTT framing, multiple subscriptions, partial grants and fragmented delivery passed.");
}
