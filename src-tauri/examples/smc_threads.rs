// Opens the SMC from 4 threads at once and reads 10 times each (looking for a hang).
use underground_lib::collector::smc::Smc;
fn main() {
    let hs: Vec<_> = (0..4).map(|i| std::thread::spawn(move || {
        let mut s = Smc::open().expect("smc");
        for _ in 0..10 { s.read(); }
        println!("thread {i} done");
    })).collect();
    for h in hs { h.join().unwrap(); }
}
