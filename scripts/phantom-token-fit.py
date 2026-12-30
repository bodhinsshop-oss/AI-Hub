"""Train on source-grouped RAGTruth QA/summary training rows. No text, hashes,
labels or word IDs are present in the generated prediction code."""
import os
os.environ["OMP_NUM_THREADS"] = "2"
os.environ["OPENBLAS_NUM_THREADS"] = "1"
import json
from pathlib import Path
import numpy as np
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import roc_auc_score
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

root = Path('.test-artifacts/phantom-v2')

def load(name):
    meta = json.loads((root / f'words-{name}.json').read_text(encoding="utf-8"))
    features = np.memmap(root / f'words-{name}.bin', mode='r', dtype=np.float32,
                         shape=(meta['count'],meta['width']))
    return features,meta["info"]

def describe(pred, example):
    seq = pred[example['offset']:example['offset']+example['n']]
    if not len(seq):
        seq = np.zeros(1)
    sorted_p = np.sort(seq)[::-1]
    peak = np.argmax(seq)
    high = seq[seq >= .15]
    return {
        **example['features'],
        "maxLocal": float(sorted_p[0]),
        "meanLocal": float(np.mean(seq)),
        "peakWindow": float(np.mean(seq[max(0,peak-2):peak+3])),
        "topThree": float(np.mean(sorted_p[:3])),
        "upperRange": float(np.mean(sorted_p[:10])),
        "localCount": len(high),
        "localTotal": float(np.sum(seq)),
        "rootTotal": float(np.sum(seq) / np.sqrt(len(seq))),
        "burst": float(np.max(np.convolve(seq,np.ones(4)/4,mode='full'))),
    }

def metrics(pred,truth):
    print("AUC", round(roc_auc_score(truth,pred),4),flush=True)
    for cutoff in (.50,.55,.60,.62,.64,.66,.68,.70,.72,.75,.8):
        print(cutoff,*[round(float((pred[truth==label]>=cutoff).mean()),4) for label in (1,0)])

def serialize(model):
    trees=[]
    for block in model._predictors:
        rows=[]
        for node in block[0].nodes:
            if node["is_leaf"]:
                rows.append([round(float(node["value"]),8)])
            else:
                rows.append([int(node['feature_idx']),float(node['num_threshold']),
                             int(node['left']),int(node['right'])])
        trees.append(json.dumps(rows,separators=(',',':')))
    return "// Generated with scripts/phantom-token-fit.py on training documents only.\n"+ \
        f"export const prior = {float(model._baseline_prediction[0,0]):.12g}\n"+ \
        "export const trees = [\n  "+",\n  ".join(trees)+",\n]\n"

def fit():
    tokens,examples = load("train")
    if len(examples)!=9647 or len({r["id"] for r in examples})!=9647:
        raise ValueError("Expected all training documents")
    model = HistGradientBoostingClassifier(max_iter=95,max_leaf_nodes=13,l2_regularization=1,
        learning_rate=.10,min_samples_leaf=75,early_stopping=False,random_state=456)
    rng=np.random.default_rng(873)
    chosen=rng.random(len(tokens),dtype=np.float32)<.22
    word_predictions = np.zeros(len(tokens))
    for fold in [0,1,2,3,4,None]:
        validation=tokens[:,1]==fold if fold is not None else np.zeros(len(tokens),bool)
        fit_rows=chosen & ~validation
        model.fit(tokens[fit_rows,2:],tokens[fit_rows,0])
        indices=np.flatnonzero(validation)
        for start in range(0,len(indices),20000):
            part=indices[start:start+20000]
            word_predictions[part]=model.predict_proba(tokens[part,2:])[:,1]
        print("Fitted",fold,flush=True)
    enriched = [describe(word_predictions,r) for r in examples]
    features = list(enriched[0])
    x=np.array([list(r.values()) for r in enriched])
    y=np.array([r['issue'] for r in examples])
    folds=np.array([r['fold'] for r in examples])
    stack = make_pipeline(StandardScaler(),LogisticRegression(C=.1,max_iter=500))
    stack.fit(x,y)
    scale,logit = stack.steps[0][1],stack.steps[1][1]
    weights=logit.coef_[0]/scale.scale_
    intercept=logit.intercept_[0] - np.dot(weights,scale.mean_)
    pairs="\n".join(f"  {name}: {weight:.10g}," for name,weight in zip(features,weights))
    output=serialize(model)+"export const coefficients = {\n"+pairs+"\n}\n"+f"export const intercept = {intercept:.10g}\n"
    (root/"lexical.mjs").write_text(output,encoding='utf-8',newline='\n')
    preview,rows=load("preview")
    probs=model.predict_proba(preview[:,2:])[:,1]
    xp=np.array([list(describe(probs,r).values()) for r in rows])
    print('Earlier development preview')
    metrics(stack.predict_proba(xp)[:,1],np.array([r['issue'] for r in rows]))
    # A development check of the second stage. The complete pipeline is
    # evaluated independently by phantom-accuracy.mjs after freezing.
    pred=np.zeros(len(x))
    for f in range(5):
        stack.fit(x[folds!=f],y[folds!=f])
        pred[folds==f]=stack.predict_proba(x[folds==f])[:,1]
    print('Training groups')
    metrics(pred,y)

if __name__=='__main__':
    fit()
