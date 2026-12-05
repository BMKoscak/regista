// Language models the desktop app offers. URIs are the ones node-llama-cpp recommends and resolves from Hugging Face.
// Sizes are approximate download sizes for the Q4_K_M files.
export const MODELS = [
  {
    id: 'qwen3.5-9b',
    label: 'Qwen 3.5 9B',
    uri: 'hf:unsloth/Qwen3.5-9B-GGUF:Q4_K_M',
    size: 5.7e9,
    needs: 'A graphics card with 8 GB, or 16 GB of memory',
    note: 'The best fit for most gaming PCs and recent laptops.',
    minVram: 7e9,
  },
  {
    id: 'gemma-4-12b',
    label: 'Gemma 4 12B',
    uri: 'hf:giladgd/gemma-4-12B-it-GGUF:Q4_K_M',
    size: 7.4e9,
    needs: 'A graphics card with 10 to 12 GB',
    note: 'A step up from the 9B if your graphics card has the memory.',
    minVram: 10e9,
  },
  {
    id: 'qwen3.6-35b-a3b',
    label: 'Qwen 3.6 35B A3B',
    uri: 'hf:unsloth/Qwen3.6-35B-A3B-GGUF:Q4_K_M',
    size: 21e9,
    needs: 'A 24 GB graphics card, or 32 GB of memory',
    note: 'The largest here. Only a small part of it works on each word, so it stays quick for its size.',
    minVram: 20e9,
  },
  {
    id: 'qwen3.5-4b',
    label: 'Qwen 3.5 4B',
    uri: 'hf:unsloth/Qwen3.5-4B-GGUF:Q4_K_M',
    size: 2.7e9,
    needs: 'Any computer with 8 GB of memory',
    note: 'For laptops without a graphics card.',
    minVram: 0,
  },
];
