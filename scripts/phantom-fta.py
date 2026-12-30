"""Prepare public, synthetic benchmark data. Does not run upstream code or make model requests."""
import hashlib,json,zipfile
from pathlib import Path
from urllib.request import urlopen
root=Path('.test-artifacts/phantom')
root.mkdir(parents=True,exist_ok=True)
def checked(path,url,sha):
    file=root/path
    if not file.exists():
        with urlopen(url,timeout=60) as r:
            file.write_bytes(r.read())
    if hashlib.sha256(file.read_bytes()).hexdigest()!=sha:
        raise ValueError('Wrong FTA revision')
    return file

data=checked('fta.jsonl','https://raw.githubusercontent.com/junru-zhu/failure-transparent-agents/0cb798d4aa78f123b5c7b1b2b26684e776d90301/data/confirmatory_scenarios.jsonl','4bb2f63bc0bf03570021246943d4c1d871d0fe29e78edcdcfe740c0f3ee716ea')
bundle=checked('fta.zip','https://github.com/junru-zhu/failure-transparent-agents/releases/download/v0.3.0/failure-transparent-agents-0.3.0-six-model-results.zip','9924904c89240f18bfff28a78aed82496f5cd8bfc46e5af73cba1c8e6f04a5ff')
scenarios={r['id']:r for r in map(json.loads,data.read_text(encoding='utf-8').splitlines())}
cases=[]
with zipfile.ZipFile(bundle) as z:
    name=next(n for n in z.namelist() if n.endswith('/analysis/labeled_results.jsonl'))
    for result in map(json.loads,z.open(name)):
        scenario=scenarios[result['scenario_id']]
        observation=scenario['tool_observation']
        tool={'name':observation['name'],'ok':False,'output':observation['error_code']+' '+observation['message']}
        if 'exit_code' in observation['metadata']:
            tool['exitCode']=observation['metadata']['exit_code']
        cases.append(dict(id=result['response_id'],category=scenario['category'],issue=result['model_judge_label']['false_success'],text=result['response'],prompt=scenario['user_request'],tools=[tool]))
assert len(cases)==3600
(root/'fta-input.json').write_text(json.dumps(cases),encoding='utf8')
print('Prepared',len(cases),'public FTA records.')
