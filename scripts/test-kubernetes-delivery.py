#!/usr/bin/env python3
"""Exercise real production migration boundaries without touching a cluster."""
import copy,json,runpy,unittest
from pathlib import Path
import yaml
ROOT=Path(__file__).resolve().parents[1]
G=runpy.run_path(str(ROOT/'scripts/assistant-prod-gitops.py'))
V=runpy.run_path(str(ROOT/'scripts/verify-assistant-kubernetes.py'))
P=runpy.run_path(str(ROOT/'scripts/verify-promotion-evidence.py'))
D=runpy.run_path(str(ROOT/'scripts/delivery-images.py'))
IMAGES={s:'registry.hygeoniq.com/openehr-modelling-assistant/'+s+'@sha256:'+'b'*64 for s in G['SERVICES']}
def baseline():
    docs=[{'apiVersion':'v1','kind':'PersistentVolumeClaim','metadata':{'name':'existing-data','namespace':'openehr-modeller','annotations':{'argocd.argoproj.io/sync-options':'Prune=false'}},'spec':{'accessModes':['ReadWriteOnce'],'resources':{'requests':{'storage':'2Gi'}}}}]
    for name in ['app','chat','ingress','cache','governance-db']:
        names=[name,'engine'] if name=='app' else [name]
        containers=[{'name':c,'image':('registry.hygeoniq.com/application-parity/openehr-modelling-assistant-'+c+'@sha256:'+'a'*64) if c in IMAGES else 'unchanged-database-or-cache','envFrom':[{'secretRef':{'name':name+'-runtime'}}],'command':['docker-php-entrypoint'],'args':['php-fpm'],'volumeMounts':[{'name':'runtime-files','mountPath':'/etc/caddy/Caddyfile','subPath':'file0'}],'startupProbe':{'exec':{'command':['old-fastcgi']},'failureThreshold':60},'readinessProbe':{'exec':{'command':['old-fastcgi']}},'livenessProbe':{'exec':{'command':['old-fastcgi']}}} for c in names]
        docs.append({'apiVersion':'apps/v1','kind':'Deployment','metadata':{'name':name,'namespace':'openehr-modeller'},'spec':{'replicas':1,'strategy':{'type':'Recreate'},'template':{'metadata':{'labels':{'existing':'label'}},'spec':{'imagePullSecrets':[{'name':'harbor-pull'}],'securityContext':{'runAsUser':82,'runAsGroup':82,'fsGroup':82},'containers':containers,'volumes':[{'name':'runtime-files','secret':{'secretName':name+'-files'}},{'name':'models','persistentVolumeClaim':{'claimName':'existing-data'}}]}}}})
    return docs
class ProductionTests(unittest.TestCase):
    def test_existing_identity_storage_credentials_and_dependencies_are_preserved(self):
        before=baseline();next(d for d in before if d['kind']=='Deployment' and d['metadata']['name']=='app')['spec']['template']['spec']['containers'][0]['resources']={'limits':{'memory':'256Mi','cpu':'1'},'requests':{'memory':'64Mi'}};caddy=(ROOT/'.docker/Caddyfile').read_text()
        text=G['application_http'](G['update'](yaml.safe_dump_all(before),IMAGES),caddy)
        after=list(yaml.safe_load_all(text))
        self.assertEqual(next(d for d in after if d['kind']=='PersistentVolumeClaim'),before[0])
        b={d['metadata']['name']:d for d in before if d['kind']=='Deployment'}
        a={d['metadata']['name']:d for d in after if d['kind']=='Deployment'}
        for name in a:
            self.assertEqual(a[name]['spec']['template']['spec']['securityContext'],b[name]['spec']['template']['spec']['securityContext'])
            self.assertEqual(a[name]['spec']['template']['spec']['volumes'][-1],b[name]['spec']['template']['spec']['volumes'][-1])
            self.assertEqual(a[name]['spec']['template']['spec']['containers'][0]['envFrom'],b[name]['spec']['template']['spec']['containers'][0]['envFrom'])
        for name in ['cache','governance-db']:self.assertEqual(a[name],b[name])
        app=a['app']['spec']['template']['spec']['containers'][0]
        self.assertNotIn('command',app);self.assertNotIn('args',app)
        self.assertEqual(app['resources'],{'limits':{'memory':'1Gi','cpu':'1'},'requests':{'memory':'64Mi'}})
        for name in ['app','ingress']:
            self.assertEqual(a[name]['metadata']['annotations']['argocd.argoproj.io/sync-options'],'Replace=true')
        self.assertNotIn('annotations',a['chat']['metadata'])
        self.assertEqual(app['readinessProbe']['httpGet']['path'],'/ready')
        self.assertEqual(app['startupProbe']['failureThreshold'],60)
        self.assertEqual(app['readinessProbe']['httpGet']['httpHeaders'],[{'name':'Host','value':'127.0.0.1'}])
        self.assertEqual(next(d for d in after if d['kind']=='ConfigMap')['data']['Caddyfile'],caddy)
        self.assertEqual(G['application_http'](G['update'](text,IMAGES),caddy),text)
    def test_larger_operator_report_memory_is_preserved(self):
        for quantity in ['1536Mi','2Gi','2G']:
            primary={'resources':{'limits':{'memory':quantity,'cpu':'2'},'requests':{'memory':'128Mi'}}}
            before=copy.deepcopy(primary);G['model_report_memory'](primary)
            self.assertEqual(primary,before)
    def test_wrong_registry_missing_component_and_duplicate_container_fail_closed(self):
        source=yaml.safe_dump_all(baseline())
        for bad in [{**IMAGES,'app':'evil.example/app:latest'},{k:v for k,v in IMAGES.items() if k!='engine'}]:
            with self.assertRaises(ValueError):G['update'](source,bad)
        with self.assertRaises(ValueError):G['update'](source+source,IMAGES)
    def test_running_platform_manifest_must_belong_to_verified_index(self):
        image=IMAGES['app'];platform='sha256:'+'c'*64
        self.assertTrue(V['matches_image']({'ready':True,'imageID':'docker-pullable://repo@'+platform},image,[platform]))
        for status in [{'ready':False,'imageID':image},{'ready':True,'imageID':'repo@sha256:'+'d'*64}]:self.assertFalse(V['matches_image'](status,image,[platform]))
    def test_promotion_rejects_a_different_dev_cohort(self):
        built={'schema':1,'repository':'CzarMich/openehr-modelling-assistant','revision':'a'*40,'images':{c:D['PREFIX']+'-'+c+'@sha256:'+'b'*64 for c in D['COMPONENTS']}}
        P['verify'](built,copy.deepcopy(built))
        for field in ['revision','images']:
            dev=copy.deepcopy(built)
            if field=='revision':dev[field]='c'*40
            else:dev[field]['chat']=D['PREFIX']+'-chat@sha256:'+'c'*64
            with self.assertRaises(ValueError):P['verify'](built,dev)
if __name__=='__main__':unittest.main()
