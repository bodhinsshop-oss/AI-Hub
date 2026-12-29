# Browser routing encoder

The browser picker uses the [MinishLab potion-base-8M](https://huggingface.co/minishlab/potion-base-8M/tree/bf8b056651a2c21b8d2565580b8569da283cab23) static embedding model under the MIT license in LICENSE.txt. The encoder follows [Model2Vec](https://github.com/MinishLab/model2vec) by Stephan Tulkens and Thomas van Dongen, 2024, DOI 10.5281/zenodo.17270888.

AI Hub distributes the weights as per-row symmetric int8 values with float32 scales. The original tokenizer vocabulary is an indexed list. The worker downloads these files from this site and analyzes prompts in the browser.
